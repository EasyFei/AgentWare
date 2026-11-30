"""FastAPI transport and account isolation for ScreenWatch."""

import contextlib
import hashlib
import json
import os
import re
import secrets
import sqlite3
import threading
import time
from collections import defaultdict, deque
from pathlib import Path
from urllib.parse import urlparse

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, FileResponse

from .engine import Engine, Market, Model, Problem, ROOT, Store, load_env, now


def create_app(data_dir=None, start_workers=True):
    load_env()
    folder = Path(data_dir or os.environ.get("DATA_DIR", str(ROOT / "data")))
    folder.mkdir(parents=True, exist_ok=True)
    auth_path = folder / "accounts.sqlite3"
    with contextlib.closing(sqlite3.connect(auth_path)) as db, db:
        db.executescript(
            "CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,salt TEXT,password TEXT);"
            "CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,user_id TEXT,expires REAL);"
        )
    registry, lock, limits = {}, threading.RLock(), defaultdict(deque)
    market, model = (
        Market(os.environ.get("ALLOW_LIVE_DATA", "false").lower() == "true"),
        Model(),
    )

    def workspace(uid):
        with lock:
            if uid not in registry:
                store = Store(folder / (uid + ".sqlite3"))
                engine = Engine(store, market, model)
                registry[uid] = (store, engine)
                if start_workers:
                    threading.Thread(target=engine.loop, daemon=True).start()
            return registry[uid][0]

    @contextlib.asynccontextmanager
    async def lifespan(_app):
        with contextlib.closing(sqlite3.connect(auth_path)) as db, db:
            for row in db.execute("SELECT id FROM users"):
                workspace(row[0])
        yield
        for _, engine in registry.values():
            engine.shutdown.set()

    app = FastAPI(title="ScreenWatch Agentware", lifespan=lifespan)
    app.state.registry = registry
    app.state.workspace = workspace

    @app.middleware("http")
    async def boundary(request, call_next):
        allowed_hosts = {
            "127.0.0.1",
            "localhost",
            "::1",
            urlparse(os.environ.get("APP_ORIGIN", "http://127.0.0.1:5173")).hostname,
        }
        if not start_workers:
            allowed_hosts.add("testserver")
        if request.url.hostname not in allowed_hosts:
            return JSONResponse(
                {
                    "error": {
                        "code": "host_rejected",
                        "message": "Untrusted request host",
                    }
                },
                status_code=403,
            )
        if request.method in {"POST", "PATCH", "DELETE"}:
            origin = request.headers.get("origin")
            allowed = {
                os.environ.get("APP_ORIGIN", "http://127.0.0.1:5173"),
                "http://localhost:5173",
                str(request.base_url).rstrip("/"),
            }
            if origin and origin not in allowed:
                return JSONResponse(
                    {
                        "error": {
                            "code": "origin_rejected",
                            "message": "Cross-origin write rejected",
                        }
                    },
                    status_code=403,
                )
        size = request.headers.get("content-length", "0")
        if not size.isdigit() or int(size) > 32768:
            return JSONResponse(
                {
                    "error": {
                        "code": "body_limit",
                        "message": "Request body exceeds 32 KB",
                    }
                },
                status_code=413,
            )
        key = (
            request.client.host if request.client else "local",
            request.url.path.startswith("/api/auth/"),
        )
        with lock:
            queue = limits[key]
            while queue and queue[0] < time.monotonic() - 60:
                queue.popleft()
            limit = 30 if key[1] else 180
            if len(queue) >= limit:
                return JSONResponse(
                    {
                        "error": {
                            "code": "rate_limit",
                            "message": "Try again in one minute",
                        }
                    },
                    status_code=429,
                )
            queue.append(time.monotonic())
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    @app.exception_handler(Problem)
    async def expected(_request, exc):
        return JSONResponse(
            {
                "error": {
                    "code": "unauthenticated"
                    if exc.status == 401
                    else "request_failed",
                    "message": str(exc),
                }
            },
            status_code=exc.status,
        )

    @app.exception_handler(Exception)
    async def unexpected(_request, _exc):
        return JSONResponse(
            {
                "error": {
                    "code": "service_error",
                    "message": "The service is temporarily unavailable. Please try again.",
                }
            },
            status_code=503,
        )

    def account(request):
        token = request.cookies.get("session", "")
        digest = hashlib.sha256(token.encode()).hexdigest()
        with contextlib.closing(sqlite3.connect(auth_path)) as db, db:
            user = db.execute(
                "SELECT users.id,email FROM sessions JOIN users ON users.id=sessions.user_id WHERE hash=? AND expires>?",
                (digest, time.time()),
            ).fetchone()
        if not user:
            raise Problem("Sign in to continue", 401)
        return {"id": user[0], "email": user[1]}

    async def body(request):
        raw = bytearray()
        async for chunk in request.stream():
            if len(raw) + len(chunk) > 32768:
                raise Problem("Request too large", 413)
            raw.extend(chunk)
        try:
            result = json.loads(raw) if raw else {}
        except ValueError:
            raise Problem("Invalid JSON")
        if not isinstance(result, dict):
            raise Problem("JSON object required")
        return result

    @app.get("/api/health")
    def health():
        return {
            "ok": True,
            "live_enabled": market.allow_live,
            "ai_enabled": bool(model.key),
        }

    @app.post("/api/auth/{action}")
    async def auth(action: str, request: Request):
        if action == "logout":
            token = request.cookies.get("session", "")
            with contextlib.closing(sqlite3.connect(auth_path)) as db, db:
                db.execute(
                    "DELETE FROM sessions WHERE hash=?",
                    (hashlib.sha256(token.encode()).hexdigest(),),
                )
            response = JSONResponse({"ok": True})
            response.delete_cookie("session")
            return response
        data = await body(request)
        email, password = data.get("email", ""), data.get("password", "")
        if (
            not isinstance(email, str)
            or not isinstance(password, str)
            or not re.fullmatch(r"[^\s@]{1,80}@[^\s@]{1,80}\.[^\s@]{1,20}", email)
            or not 10 <= len(password) <= 128
        ):
            raise Problem("Enter an email and a password of 10–128 characters")
        email = email.lower()
        with contextlib.closing(sqlite3.connect(auth_path, timeout=10)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            user = db.execute(
                "SELECT id,salt,password FROM users WHERE email=?", (email,)
            ).fetchone()
            if action == "register":
                if user:
                    raise Problem("Unable to create this account", 409)
                if db.execute("SELECT count(*) FROM users").fetchone()[0] >= 12:
                    raise Problem("Local demo account limit reached", 409)
                uid, salt = secrets.token_hex(16), secrets.token_hex(16)
                digest = hashlib.scrypt(
                    password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1
                ).hex()
                db.execute(
                    "INSERT INTO users VALUES (?,?,?,?)", (uid, email, salt, digest)
                )
            elif action == "login":
                salt = user[1] if user else "00" * 16
                digest = hashlib.scrypt(
                    password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1
                ).hex()
                if not user or not secrets.compare_digest(digest, user[2]):
                    raise Problem("Email or password is incorrect", 401)
                uid = user[0]
            else:
                raise Problem("Not found", 404)
            token = secrets.token_urlsafe(32)
            db.execute(
                "INSERT INTO sessions VALUES (?,?,?)",
                (
                    hashlib.sha256(token.encode()).hexdigest(),
                    uid,
                    time.time() + 86400 * 7,
                ),
            )
        workspace(uid)
        response = JSONResponse({"id": uid, "email": email})
        response.set_cookie(
            "session",
            token,
            httponly=True,
            samesite="strict",
            secure=request.url.scheme == "https",
            max_age=86400 * 7,
        )
        return response

    @app.get("/api/auth/me")
    def me(request: Request):
        return account(request)

    @app.api_route("/api/{route:path}", methods=["GET", "POST", "PATCH", "DELETE"])
    async def api(route: str, request: Request):
        user = account(request)
        store = workspace(user["id"])
        method = request.method
        data = await body(request) if method != "GET" else {}
        state = store.overview()
        key = request.headers.get("Idempotency-Key")

        def enqueue(screen_id, monitor_id=None):
            if not key or not re.fullmatch(r"[A-Za-z0-9_\-]{8,100}", key):
                raise Problem("Idempotency-Key required")
            return store.enqueue(screen_id, monitor_id, key)

        if route == "state" and method == "GET":
            state["capabilities"] = {"ai": bool(model.key), "live": market.allow_live}
            return state
        if route == "screeners/default" and method == "GET":
            return {
                "preview": market.scan(
                    {
                        "filters": [],
                        "sort": "market_cap",
                        "descending": True,
                        "limit": 8,
                    },
                    "demo",
                ),
                "mode": "demo",
            }
        if route == "screeners" and method == "POST":
            prompt, mode = data.get("prompt", ""), data.get("mode", "demo")
            if not isinstance(prompt, str) or not 1 <= len(prompt.strip()) <= 500:
                raise Problem("Screening request must contain 1–500 characters")
            if mode not in {"demo", "live"} or (
                mode == "live" and not market.allow_live
            ):
                raise Problem("Live data is disabled")
            if state["paused"]:
                raise Problem("Emergency stop is active", 409)
            spec = model.plan(prompt)
            return store.screen(prompt, spec, mode, market.scan(spec, mode))
        screen_match = re.fullmatch(r"screeners/([a-f0-9]{16})(/refresh)?", route)
        if screen_match:
            screen = store.one("screens", screen_match[1])
            if method == "POST" and screen_match[2]:
                return {
                    **screen,
                    "preview": market.scan(screen["spec"], screen["mode"]),
                }
            if method == "GET" and not screen_match[2]:
                return screen
        if route == "monitors":
            if method == "GET":
                return {"items": state["monitors"]}
            if method == "POST":
                monitor = store.monitor(
                    data.get("source_screen_id"),
                    data.get("name"),
                    data.get("interval_seconds", 86400),
                )
                run = store.enqueue(
                    monitor["screen_id"], monitor["id"], "initial-" + monitor["id"]
                )
                with store.db() as db:
                    db.execute(
                        "UPDATE monitors SET next_due=? WHERE id=?",
                        (time.time() + monitor["interval_seconds"], monitor["id"]),
                    )
                return {**monitor, "initial_run": run}
        monitor_match = re.fullmatch(
            r"monitors/([a-f0-9]{16})(?:/(status|runs))?", route
        )
        if monitor_match:
            monitor = store.one("monitors", monitor_match[1])
            action = monitor_match[2]
            if action == "runs":
                if method == "GET":
                    return {
                        "items": [
                            r for r in state["runs"] if r["monitor_id"] == monitor["id"]
                        ]
                    }
                if method == "POST":
                    return enqueue(monitor["screen_id"], monitor["id"])
            if action == "status" and method == "PATCH":
                if data.get("status") not in {"active", "paused"}:
                    raise Problem("Status must be active or paused")
                enabled = data["status"] == "active"
                with store.db() as db:
                    db.execute(
                        "UPDATE monitors SET enabled=?,next_due=? WHERE id=?",
                        (
                            int(enabled),
                            time.time() + monitor["interval_seconds"],
                            monitor["id"],
                        ),
                    )
                    if not enabled:
                        db.execute(
                            "UPDATE runs SET status='cancelled',finished_at=? WHERE monitor_id=? AND status='queued'",
                            (now(), monitor["id"]),
                        )
                return store.one("monitors", monitor["id"])
            if not action and method == "GET":
                return monitor
            if not action and method == "DELETE":
                with store.db() as db:
                    db.execute(
                        "UPDATE monitors SET enabled=0 WHERE id=?", (monitor["id"],)
                    )
                    db.execute(
                        "UPDATE runs SET cancel_requested=1 WHERE monitor_id=? AND status='running'",
                        (monitor["id"],),
                    )
                    db.execute(
                        "UPDATE runs SET status='cancelled',finished_at=? WHERE monitor_id=? AND status='queued'",
                        (now(), monitor["id"]),
                    )
                # Archive instead of erasing execution evidence.
                return {"archived": True}
        if route == "runs":
            if method == "GET":
                return {"items": state["runs"]}
            if method == "POST":
                return enqueue(data.get("screen_id"))
        run_match = re.fullmatch(r"runs/([a-f0-9]{16})(?:/(cancel|retry))?", route)
        if run_match:
            run = store.one("runs", run_match[1])
            if run_match[2] == "cancel" and method == "POST":
                store.cancel(run["id"])
                return store.one("runs", run["id"])
            if run_match[2] == "retry" and method == "POST":
                if run["status"] in {"running", "queued"}:
                    raise Problem("Run is still active", 409)
                return enqueue(run["screen_id"], run["monitor_id"])
            if method == "GET" and not run_match[2]:
                with store.db() as db:
                    events = [
                        store.unpack(r)
                        for r in db.execute(
                            "SELECT * FROM events WHERE run_id=? ORDER BY id",
                            (run["id"],),
                        )
                    ]
                return {**run, "events": events}
        if route == "stop" and method == "POST":
            store.stop_all()
            return {"paused": True}
        if route == "resume" and method == "POST":
            with store.db() as db:
                db.execute("UPDATE settings SET value='0' WHERE key='paused'")
            return {"paused": False}
        raise Problem("Not found", 404)

    @app.get("/{path:path}")
    def frontend(path: str):
        root = ROOT / "frontend" / "dist"
        target = root / path
        if not target.resolve().is_relative_to(root.resolve()):
            raise Problem("Not found", 404)
        if path and target.is_file():
            return FileResponse(target)
        if (root / "index.html").exists():
            return FileResponse(root / "index.html")
        return JSONResponse(
            {"message": "Run the React frontend at http://127.0.0.1:5173"}
        )

    return app


app = create_app()
