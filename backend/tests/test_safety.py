import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient
from app.engine import (
    Budget,
    Engine,
    Market,
    Model,
    Problem,
    Stopped,
    Store,
    demo_plan,
    validate_spec,
)
from app.main import create_app


class AgentSafety(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.store = Store(Path(self.temp.name) / "test.sqlite3")
        self.market = Market()
        self.model = Model()
        self.model.key = ""
        self.spec = demo_plan("price below 200 and market cap above 100b")
        self.screen = self.store.screen(
            "test", self.spec, "demo", self.market.scan(self.spec, "demo")
        )
        self.engine = Engine(self.store, self.market, self.model)

    def tearDown(self):
        self.temp.cleanup()

    def test_unsupported_plan_and_prompt_are_rejected(self):
        for value in [float("nan"), True, "10"]:
            with self.assertRaises(Problem):
                validate_spec(
                    {"filters": [{"field": "price", "op": "lt", "value": value}]}
                )
        with self.assertRaises(Problem):
            demo_plan("price below 200 and profitable companies")

    def test_idempotency_and_conflicting_request(self):
        first = self.store.enqueue(self.screen["id"], request_key="request-123")
        second = self.store.enqueue(self.screen["id"], request_key="request-123")
        self.assertEqual(first["id"], second["id"])
        other = self.store.screen("other", self.spec, "demo", [])
        with self.assertRaises(Problem):
            self.store.enqueue(other["id"], request_key="request-123")

    def test_stop_cancels_queue_and_blocks_new_work(self):
        run = self.store.enqueue(self.screen["id"])
        self.store.stop_all()
        self.assertEqual(self.store.one("runs", run["id"])["status"], "cancelled")
        self.assertIsNone(self.engine.claim())
        with self.assertRaises(Problem):
            self.store.enqueue(self.screen["id"])

    def test_stop_during_tool_cannot_publish_report(self):
        run = self.store.enqueue(self.screen["id"])
        claimed = self.engine.claim()
        original = self.market.history

        def stop_in_tool(*args):
            self.store.stop_all()
            return original(*args)

        self.market.history = stop_in_tool
        self.engine.execute(claimed)
        result = self.store.one("runs", run["id"])
        self.assertEqual(result["status"], "cancelled")
        self.assertIsNone(result["report"])

    def test_demo_executes_and_preserves_spec(self):
        self.store.enqueue(self.screen["id"])
        run = self.engine.claim()
        self.engine.execute(run)
        result = self.store.one("runs", run["id"])
        self.assertEqual(result["status"], "completed")
        self.assertEqual(result["report"]["mode"], "demo")
        self.assertEqual(result["report"]["spec"], self.spec)
        self.assertEqual(len(result["report"]["research"]), 3)
        self.assertEqual(result["report"]["entered"], [])

    def test_budget_and_restart_recovery(self):
        self.store.enqueue(self.screen["id"])
        run = self.engine.claim()
        with self.assertRaises(Stopped):
            Budget(self.store, run["id"], calls=0).call("forbidden", lambda: None)
        self.engine.recover()
        self.assertEqual(self.store.one("runs", run["id"])["status"], "interrupted")

    def test_single_active_execution_per_monitor(self):
        monitor = self.store.monitor(self.screen["id"], "Daily", 60)
        self.store.enqueue(self.screen["id"], monitor["id"])
        with self.assertRaises(Problem):
            self.store.enqueue(self.screen["id"], monitor["id"])


class ApiIsolation(unittest.TestCase):
    def test_untrusted_host_and_chunked_request_limits(self):
        with tempfile.TemporaryDirectory() as folder:
            app = create_app(folder, start_workers=False)
            client = TestClient(app)
            self.assertEqual(
                client.get(
                    "/api/health", headers={"Host": "attacker.invalid"}
                ).status_code,
                403,
            )
            self.assertEqual(
                client.post(
                    "/api/auth/register",
                    content=iter([b"x" * 8192 for _ in range(5)]),
                    headers={"Content-Type": "application/json"},
                ).status_code,
                413,
            )

    def test_auth_owner_isolation_and_origin_boundary(self):
        with tempfile.TemporaryDirectory() as folder:
            app = create_app(folder, start_workers=False)
            a, b = TestClient(app), TestClient(app)
            self.assertEqual(a.get("/api/state").status_code, 401)
            for client, email in [(a, "first@example.com"), (b, "second@example.com")]:
                result = client.post(
                    "/api/auth/register",
                    json={"email": email, "password": "test-password-123"},
                )
                self.assertEqual(result.status_code, 200, result.text)
            screen = a.post("/api/screeners", json={"prompt": "price below 200"}).json()
            self.assertEqual(b.get("/api/screeners/" + screen["id"]).status_code, 404)
            blocked = a.post(
                "/api/stop", json={}, headers={"Origin": "https://attacker.example"}
            )
            self.assertEqual(blocked.status_code, 403)
            monitor = a.post(
                "/api/monitors",
                json={
                    "source_screen_id": screen["id"],
                    "name": "Watch",
                    "interval_seconds": 60,
                },
            ).json()
            self.assertEqual(monitor["initial_run"]["status"], "queued")
            self.assertEqual(a.post("/api/stop", json={}).status_code, 200)
            state = a.get("/api/state").json()
            self.assertTrue(state["paused"])
            self.assertEqual(state["runs"][0]["status"], "cancelled")
            self.assertFalse(b.get("/api/state").json()["paused"])


if __name__ == "__main__":
    unittest.main()
