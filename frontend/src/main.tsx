import {
  StrictMode,
  useCallback,
  useEffect,
  useState,
  type FormEvent,
} from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  Link,
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from "react-router";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BookmarkCheck,
  Check,
  ChevronRight,
  Clock3,
  LogOut,
  Moon,
  Pause,
  Play,
  Plus,
  Radar,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Square,
  Sun,
  X,
} from "lucide-react";
import "./style.css";

type Stock = {
  symbol: string;
  name: string;
  price: number;
  change_pct: number;
  volume: number;
  market_cap: number;
  pe: number;
};
type Spec = {
  filters: { field: string; op: string; value: number }[];
  sort: string;
  descending: boolean;
  limit: number;
};
type Screen = {
  id: string;
  prompt: string;
  mode: string;
  spec: Spec;
  preview: Stock[];
  created_at: string;
};
type Monitor = {
  id: string;
  name: string;
  screen_id: string;
  enabled: number;
  interval_seconds: number;
  next_due: number;
  created_at: string;
};
type Report = {
  mode: string;
  rows: Stock[];
  entered: string[];
  exited: string[];
  comparison: string;
  research: {
    symbol: string;
    observation: string;
    evidence: { source: string; closes: number[] };
  }[];
  warnings: string[];
  limitations: string[];
  interpretation?: { summary: string; risks: string[] };
};
type Run = {
  id: string;
  monitor_id: string | null;
  screen_id: string;
  status: string;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  report: Report | null;
  error: string | null;
  events?: {
    id: number;
    created_at: string;
    tool: string;
    status: string;
    detail: object;
  }[];
};
type State = {
  screens: Screen[];
  monitors: Monitor[];
  runs: Run[];
  paused: boolean;
  capabilities: { live: boolean; ai: boolean };
};
type User = { id: string; email: string };
async function api<T>(
  path: string,
  method = "GET",
  data?: unknown,
): Promise<T> {
  const response = await fetch("/api" + path, {
    method,
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(method === "POST" ? { "Idempotency-Key": crypto.randomUUID() } : {}),
    },
    ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
  });
  const body = await response.json();
  if (!response.ok)
    throw new Error(body.error?.message || body.error || "Request failed");
  return body;
}
const number = (v: number | null, digits = 0) =>
  v == null
    ? "—"
    : Intl.NumberFormat("en-US", {
        maximumFractionDigits: digits,
        notation: Math.abs(v) >= 1e6 ? "compact" : "standard",
      }).format(v);
const date = (v: string | null) =>
  v
    ? new Date(v).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";
const active = (r: Run) => ["queued", "running"].includes(r.status);
function Brand() {
  return (
    <Link to="/" className="brand">
      <span className="brand-icon">
        <Radar size={22} />
      </span>
      ScreenWatch<span className="brand-dot">.</span>
    </Link>
  );
}
function Badge({
  children,
  tone = "",
}: {
  children: React.ReactNode;
  tone?: string;
}) {
  return <span className={"badge " + tone}>{children}</span>;
}
function StockTable({ rows }: { rows: Stock[] }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Company</th>
            <th>Price</th>
            <th>Change</th>
            <th>Market cap</th>
            <th>Volume</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.symbol}>
              <td>
                <span className="ticker">{r.symbol.slice(0, 2)}</span>
                <span className="company">
                  <strong>{r.symbol}</strong>
                  <small>{r.name}</small>
                </span>
              </td>
              <td>${number(r.price, 2)}</td>
              <td className={r.change_pct >= 0 ? "positive" : "negative"}>
                {r.change_pct > 0 ? "+" : ""}
                {number(r.change_pct, 2)}%
              </td>
              <td>${number(r.market_cap)}</td>
              <td>{number(r.volume)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && (
        <div className="empty">
          No stocks match these conditions. A zero-match screen can still be
          monitored.
        </div>
      )}
    </div>
  );
}
function Criteria({ screen }: { screen: Screen }) {
  return (
    <div className="criteria">
      <div className="eyebrow">
        <Check size={14} />
        SAVED INVESTMENT CONDITIONS
      </div>
      <h3>{screen.prompt}</h3>
      <div className="chips">
        {screen.spec.filters.map((f, i) => (
          <Badge key={i}>
            {f.field.replaceAll("_", " ")}{" "}
            {
              (
                { lt: "<", gt: ">", lte: "≤", gte: "≥" } as Record<
                  string,
                  string
                >
              )[f.op]
            }{" "}
            {number(f.value)}
          </Badge>
        ))}
        <Badge>
          Top {screen.spec.limit} by {screen.spec.sort.replaceAll("_", " ")}
        </Badge>
        <Badge tone="amber">
          {screen.mode === "demo" ? "Synthetic demo data" : "Live market data"}
        </Badge>
      </div>
      <p className="muted">
        These conditions are saved once and reused for every monitor run.
      </p>
    </div>
  );
}

function Auth({
  mode,
  onUser,
}: {
  mode: "login" | "register";
  onUser: (u: User) => void;
}) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const nav = useNavigate();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(e.currentTarget);
    try {
      onUser(
        await api<User>("/auth/" + mode, "POST", {
          email: form.get("email"),
          password: form.get("password"),
        }),
      );
      nav("/");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="auth">
      <div className="auth-story">
        <Brand />
        <div>
          <Badge>AGENTWARE · SCREENWATCH</Badge>
          <h1>
            Your research.
            <br />
            Always watching.
          </h1>
          <p>
            Turn a stock screen into an agent that checks the market, gathers
            evidence, and knows when to stop.
          </p>
          <div className="auth-radar">
            <Radar size={180} strokeWidth={0.6} />
          </div>
          <p className="muted">
            Read-only research. Explicit limits. A stop button you control.
          </p>
        </div>
        <small>Built for deliberate, observable automation.</small>
      </div>
      <main className="auth-form">
        <div className="card">
          <div className="eyebrow">YOUR RESEARCH WORKSPACE</div>
          <h2>{mode === "login" ? "Welcome back" : "Create your account"}</h2>
          <p className="muted">
            {mode === "login"
              ? "Sign in to your stock screens and monitors."
              : "Start with the sandbox. No API key required."}
          </p>
          <form onSubmit={submit}>
            <label>
              Email
              <input
                name="email"
                type="email"
                required
                autoComplete="email"
                placeholder="you@example.com"
              />
            </label>
            <label>
              Password
              <input
                name="password"
                type="password"
                required
                minLength={10}
                maxLength={128}
                autoComplete={
                  mode === "login" ? "current-password" : "new-password"
                }
                placeholder="At least 10 characters"
              />
            </label>
            {error && (
              <div role="alert" className="error">
                {error}
              </div>
            )}
            <button className="primary wide" disabled={busy}>
              {busy
                ? "Please wait…"
                : mode === "login"
                  ? "Sign in"
                  : "Create account"}
              <ArrowRight size={16} />
            </button>
          </form>
          <p className="muted">
            {mode === "login"
              ? "New to ScreenWatch?"
              : "Already have an account?"}{" "}
            <Link to={mode === "login" ? "/register" : "/login"}>
              {mode === "login" ? "Create an account" : "Sign in"}
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}

function RunTable({ runs, monitors }: { runs: Run[]; monitors: Monitor[] }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Monitor / execution</th>
            <th>Status</th>
            <th>Started</th>
            <th>Matched</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id}>
              <td>
                <strong>
                  {monitors.find((m) => m.id === r.monitor_id)?.name ||
                    "One-off research"}
                </strong>
                <small>{r.id.slice(0, 8)}</small>
              </td>
              <td>
                <Badge
                  tone={
                    r.status.startsWith("completed")
                      ? "green"
                      : active(r)
                        ? "amber"
                        : ""
                  }
                >
                  {r.status.replaceAll("_", " ")}
                </Badge>
              </td>
              <td>{date(r.started_at || r.created_at)}</td>
              <td>{r.report?.rows.length ?? "—"}</td>
              <td>
                <Link
                  className="text-link"
                  to={
                    r.monitor_id
                      ? `/monitors/${r.monitor_id}/runs/${r.id}`
                      : `/runs/${r.id}`
                  }
                >
                  View run <ChevronRight size={14} />
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!runs.length && (
        <div className="empty">
          <Clock3 />
          <h3>No executions yet</h3>
          <p>Create a monitor or run research from a saved screen.</p>
        </div>
      )}
    </div>
  );
}

function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined),
    [state, setState] = useState<State | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [dark, setDark] = useState(localStorage.getItem("sw-theme") === "dark");
  const location = useLocation();
  const nav = useNavigate();
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("sw-theme", dark ? "dark" : "light");
  }, [dark]);
  useEffect(() => {
    api<User>("/auth/me")
      .then(setUser)
      .catch(() => setUser(null));
  }, []);
  const refresh = useCallback(async () => {
    try {
      setState(await api<State>("/state"));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    if (!user) return;
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    return () => clearInterval(timer);
  }, [user, refresh]);
  const act = async (path: string, method = "POST", data: unknown = {}) => {
    setBusy(true);
    setError("");
    try {
      const result = await api<any>(path, method, data);
      await refresh();
      return result;
    } catch (e) {
      setError((e as Error).message);
      throw e;
    } finally {
      setBusy(false);
    }
  };
  if (user === undefined)
    return <div className="loading">Loading workspace…</div>;
  if (!user)
    return (
      <Routes>
        <Route
          path="/register"
          element={<Auth mode="register" onUser={setUser} />}
        />
        <Route path="/login" element={<Auth mode="login" onUser={setUser} />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  const section = location.pathname.startsWith("/monitors")
    ? "Monitors"
    : location.pathname.startsWith("/runs")
      ? "Run history"
      : "Screener";
  return (
    <div className="workspace">
      <aside className="sidebar">
        <Brand />
        <div className="eyebrow nav-label">WORKSPACE</div>
        <nav aria-label="Main navigation">
          <NavLink to="/" end>
            <ScanLine size={18} />
            Screener
          </NavLink>
          <NavLink to="/monitors">
            <BookmarkCheck size={18} />
            Monitors
            <span className="nav-count">
              {state?.monitors.filter((m) => m.enabled).length || 0}
            </span>
          </NavLink>
          <NavLink to="/runs">
            <Clock3 size={18} />
            Run history
          </NavLink>
        </nav>
        <div className="sidebar-bottom">
          <div className="safe-note">
            <ShieldCheck size={18} />
            <div>
              <strong>Bounded by design</strong>
              <small>Read-only tools. No trading.</small>
            </div>
          </div>
          <div className="account">
            <span className="avatar">
              {user.email.slice(0, 1).toUpperCase()}
            </span>
            <div>
              <strong>Research workspace</strong>
              <small>{user.email}</small>
            </div>
            <button
              className="icon"
              aria-label="Sign out"
              onClick={() =>
                void api("/auth/logout", "POST", {}).then(() => {
                  setUser(null);
                  setState(null);
                  nav("/login");
                })
              }
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>
      <div className="body">
        <header>
          <span>{section}</span>
          <div className="header-actions">
            <Badge tone={state?.paused ? "red" : "green"}>
              <span className="dot" />
              {state?.paused ? "Agent stopped" : "Agent ready"}
            </Badge>
            <button
              className="icon"
              aria-label="Toggle color theme"
              onClick={() => setDark(!dark)}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <button
              className={state?.paused ? "" : "danger"}
              disabled={busy}
              onClick={() =>
                void act(state?.paused ? "/resume" : "/stop").catch(() => {})
              }
            >
              {state?.paused ? <Play size={14} /> : <Square size={14} />}{" "}
              {state?.paused ? "Resume agent" : "Emergency stop"}
            </button>
          </div>
        </header>
        <main id="main-content">
          {error && (
            <div className="error" role="alert">
              {error}
              <button
                className="icon"
                aria-label="Dismiss error"
                onClick={() => setError("")}
              >
                <X size={16} />
              </button>
            </div>
          )}
          <div className="sandbox-note">
            <ShieldCheck size={15} />
            <span>
              Sandbox available · demo quotes are synthetic and clearly labeled.
              Live data is {state?.capabilities.live ? "enabled" : "off"}.
            </span>
          </div>
          {state ? (
            <Routes>
              <Route
                path="/"
                element={<Screener state={state} busy={busy} act={act} />}
              />
              <Route path="/monitors" element={<Monitors state={state} />} />
              <Route
                path="/monitors/:monitorId"
                element={<MonitorDetail state={state} busy={busy} act={act} />}
              />
              <Route
                path="/monitors/:monitorId/runs/:runId"
                element={<RunDetail act={act} busy={busy} />}
              />
              <Route
                path="/runs/:runId"
                element={<RunDetail act={act} busy={busy} />}
              />
              <Route
                path="/runs"
                element={
                  <>
                    <PageTitle
                      title="Run history"
                      text="Every execution, its evidence, and how it finished."
                    />
                    <div className="card no-pad">
                      <RunTable runs={state.runs} monitors={state.monitors} />
                    </div>
                  </>
                }
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          ) : (
            <div className="loading">Connecting to research workspace…</div>
          )}
          <footer>
            ScreenWatch · Read-only market research. Not investment advice.
          </footer>
        </main>
      </div>
    </div>
  );
}
type Action = (path: string, method?: string, data?: unknown) => Promise<any>;
function PageTitle({
  title,
  text,
  action,
}: {
  title: string;
  text: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="page-title">
      <div>
        <h1>{title}</h1>
        <p className="muted">{text}</p>
      </div>
      {action}
    </div>
  );
}
function Screener({
  state,
  busy,
  act,
}: {
  state: State;
  busy: boolean;
  act: Action;
}) {
  const nav = useNavigate(),
    location = useLocation();
  const id = new URLSearchParams(location.search).get("screen");
  const selected = state.screens.find((s) => s.id === id);
  const [prompt, setPrompt] = useState(""),
    [mode, setMode] = useState("demo"),
    [preview, setPreview] = useState<Stock[]>([]),
    [creating, setCreating] = useState(false),
    [name, setName] = useState("Daily market watch"),
    [interval, setIntervalValue] = useState(86400);
  useEffect(() => {
    api<{ preview: Stock[] }>("/screeners/default?market=america")
      .then((s) => setPreview(s.preview))
      .catch(() => {});
  }, []);
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      const s = await act("/screeners", "POST", {
        market: "america",
        prompt,
        mode,
      });
      nav("/?screen=" + s.id);
    } catch {
      /* shared error */
    }
  }
  async function monitor(e: FormEvent) {
    e.preventDefault();
    if (!selected) return;
    try {
      const m = await act("/monitors", "POST", {
        source_screen_id: selected.id,
        name,
        interval_seconds: interval,
      });
      nav("/monitors/" + m.id);
    } catch {
      /* shared error */
    }
  }
  return (
    <>
      <PageTitle
        title="Find your next research idea"
        text="Screen U.S. stocks in plain language. Turn the conditions into an ongoing monitor."
        action={<Badge>U.S. EQUITIES</Badge>}
      />
      {selected ? (
        <>
          <button
            className="text-link back"
            onClick={() => {
              setCreating(false);
              nav("/");
            }}
          >
            <ArrowLeft size={16} />
            New screen
          </button>
          <Criteria screen={selected} />
          <div className="monitor-banner">
            <div>
              <h2>Good research keeps watching.</h2>
              <p>
                Save these exact conditions. The agent checks again, compares
                the snapshot, and gathers evidence.
              </p>
            </div>
            <button className="lime" onClick={() => setCreating(!creating)}>
              <Plus size={17} />
              Create monitor
            </button>
          </div>
          {creating && (
            <form className="card monitor-form" onSubmit={monitor}>
              <label>
                Monitor name
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  maxLength={80}
                />
              </label>
              <label>
                Run interval
                <select
                  value={interval}
                  onChange={(e) => setIntervalValue(Number(e.target.value))}
                >
                  <option value={86400}>Every 24 hours</option>
                  <option value={3600}>Every hour</option>
                  <option value={60}>Every minute · demo</option>
                </select>
              </label>
              <button className="primary" disabled={busy || state.paused}>
                Create & run
              </button>
            </form>
          )}
        </>
      ) : (
        <div className="card screen-form">
          <div className="eyebrow">
            <ScanLine size={16} />
            NATURAL-LANGUAGE SCREENING
          </div>
          <h2>What are you looking for?</h2>
          <p className="muted">
            Describe numerical conditions. Your saved criteria stay the same
            across future runs.
          </p>
          <form onSubmit={submit}>
            <label className="sr-only" htmlFor="screen-prompt">
              Screening request
            </label>
            <textarea
              id="screen-prompt"
              maxLength={500}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="e.g. price below 200 and market cap above 100b"
              required
            />
            <div className="screen-controls">
              <span className="muted">
                {state.capabilities.ai
                  ? "AI compiler connected"
                  : "Demo grammar · price, market cap, volume, change, P/E"}
              </span>
              <select
                aria-label="Market data mode"
                value={mode}
                onChange={(e) => setMode(e.target.value)}
              >
                <option value="demo">Synthetic demo</option>
                {state.capabilities.live && (
                  <option value="live">Live data</option>
                )}
              </select>
              <button className="primary" disabled={busy || state.paused}>
                {busy ? (
                  <RefreshCw size={16} className="spin" />
                ) : (
                  <ScanLine size={16} />
                )}
                Run screen
              </button>
            </div>
          </form>
          <div className="examples">
            <span>TRY AN IDEA</span>
            {[
              "price below 200 and market cap above 100b",
              "volume above 40m",
              "p/e below 30",
            ].map((p) => (
              <button key={p} onClick={() => setPrompt(p)}>
                {p}
                <ArrowRight size={13} />
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="section-heading">
        <div>
          <h2>{selected ? "Screening results" : "Market preview"}</h2>
          <p className="muted">
            {selected
              ? "Saved conditions · bounded snapshot"
              : "A starting point for your next screen"}{" "}
            · synthetic values in demo mode
          </p>
        </div>
        <Badge tone="amber">
          {selected?.mode === "live" ? "LIVE" : "DEMO DATA"}
        </Badge>
      </div>
      <div className="card no-pad">
        <StockTable rows={selected?.preview || preview} />
      </div>
      {state.screens.length > 0 && !selected && (
        <section>
          <div className="section-heading">
            <h2>Recent screens</h2>
          </div>
          <div className="recent-list">
            {state.screens.slice(0, 5).map((s) => (
              <Link key={s.id} to={"/?screen=" + s.id}>
                <div>
                  <strong>{s.prompt}</strong>
                  <small>
                    {date(s.created_at)} · {s.preview.length} results
                  </small>
                </div>
                <ChevronRight size={18} />
              </Link>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
function Monitors({ state }: { state: State }) {
  return (
    <>
      <PageTitle
        title="Your research, on watch"
        text="Saved ideas. Immutable conditions. Evidence from every execution."
        action={
          <Link className="button primary" to="/">
            <Plus size={16} />
            New monitor
          </Link>
        }
      />
      <div className="summary-grid">
        <div className="card">
          <small>ACTIVE MONITORS</small>
          <strong>{state.monitors.filter((m) => m.enabled).length}</strong>
        </div>
        <div className="card">
          <small>COMPLETED EXECUTIONS</small>
          <strong>
            {state.runs.filter((r) => r.status.startsWith("completed")).length}
          </strong>
        </div>
        <div className="card">
          <small>AGENT CONTROL</small>
          <strong className="small-stat">
            {state.paused ? "Stopped" : "Ready to work"}
          </strong>
        </div>
      </div>
      {!state.monitors.length ? (
        <div className="card empty">
          <BookmarkCheck size={34} />
          <h2>Your first monitor starts with a screen.</h2>
          <p>
            Find an idea, save its conditions, and let the agent do the
            checking.
          </p>
          <Link className="button primary" to="/">
            Open screener
            <ArrowRight size={16} />
          </Link>
        </div>
      ) : (
        <div className="monitor-grid">
          {state.monitors.map((m) => {
            const s = state.screens.find((s) => s.id === m.screen_id),
              r = state.runs.find((r) => r.monitor_id === m.id);
            return (
              <Link
                className="card monitor-card"
                to={"/monitors/" + m.id}
                key={m.id}
              >
                <div className="row">
                  <span className="symbol-box">
                    <Radar size={21} />
                  </span>
                  <Badge tone={m.enabled ? "green" : ""}>
                    {m.enabled ? "Active" : "Paused"}
                  </Badge>
                </div>
                <h2>{m.name}</h2>
                <p className="muted clamp">{s?.prompt}</p>
                <div className="monitor-stats">
                  <div>
                    <small>LATEST MATCHES</small>
                    <strong>{r?.report?.rows.length ?? "—"}</strong>
                  </div>
                  <div>
                    <small>LAST EXECUTION</small>
                    <strong className="small-stat">
                      {r?.status.replaceAll("_", " ") || "Waiting"}
                    </strong>
                  </div>
                </div>
                <div className="card-foot">
                  <span>Every {number(m.interval_seconds / 60)} minutes</span>
                  <ChevronRight size={17} />
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}
function MonitorDetail({
  state,
  busy,
  act,
}: {
  state: State;
  busy: boolean;
  act: Action;
}) {
  const { monitorId } = useParams();
  const m = state.monitors.find((m) => m.id === monitorId);
  const nav = useNavigate();
  if (!m)
    return <div className="card empty">Monitor not found or loading.</div>;
  const s = state.screens.find((s) => s.id === m.screen_id);
  const runs = state.runs.filter((r) => r.monitor_id === m.id);
  const latest = runs.find((r) => r.report);
  return (
    <>
      <Link className="text-link back" to="/monitors">
        <ArrowLeft size={16} />
        All monitors
      </Link>
      <PageTitle
        title={m.name}
        text={"Created " + date(m.created_at) + " · Conditions are immutable"}
        action={
          <div className="row">
            <button
              disabled={busy}
              onClick={() =>
                void act(`/monitors/${m.id}/status`, "PATCH", {
                  status: m.enabled ? "paused" : "active",
                }).catch(() => {})
              }
            >
              {m.enabled ? <Pause size={15} /> : <Play size={15} />}{" "}
              {m.enabled ? "Pause" : "Resume"}
            </button>
            <button
              className="primary"
              disabled={busy || state.paused || runs.some(active)}
              onClick={() => void act(`/monitors/${m.id}/runs`).catch(() => {})}
            >
              <RefreshCw size={15} />
              Run now
            </button>
          </div>
        }
      />
      {s && <Criteria screen={s} />}
      <div className="summary-grid">
        <div className="card">
          <small>MONITOR STATUS</small>
          <strong className="small-stat">
            {m.enabled ? "Active" : "Paused"}
          </strong>
        </div>
        <div className="card">
          <small>MATCHED IN SNAPSHOT</small>
          <strong>{latest?.report?.rows.length ?? "—"}</strong>
        </div>
        <div className="card">
          <small>NEXT CHECK</small>
          <strong className="small-stat">
            {m.enabled
              ? date(new Date(m.next_due * 1000).toISOString())
              : "Paused"}
          </strong>
        </div>
      </div>
      {latest && (
        <Link
          className="monitor-banner"
          to={`/monitors/${m.id}/runs/${latest.id}`}
        >
          <div>
            <div className="eyebrow">LATEST RESEARCH</div>
            <h2>See what changed. Inspect the evidence.</h2>
            <p>
              {latest.report?.research.length} companies researched ·{" "}
              {date(latest.finished_at)}
            </p>
          </div>
          <ArrowRight />
        </Link>
      )}
      <div className="section-heading">
        <h2>Execution history</h2>
        <Badge>{runs.length} runs</Badge>
      </div>
      <div className="card no-pad">
        <RunTable runs={runs} monitors={state.monitors} />
      </div>
      <button
        className="subtle-danger"
        onClick={() => {
          if (
            confirm(
              "Archive this monitor? Future work stops; execution evidence is retained.",
            )
          )
            void act("/monitors/" + m.id, "DELETE")
              .then(() => nav("/monitors"))
              .catch(() => {});
        }}
      >
        Archive monitor
      </button>
    </>
  );
}
function RunDetail({ act, busy }: { act: Action; busy: boolean }) {
  const { runId } = useParams();
  const [run, setRun] = useState<Run | null>(null),
    [error, setError] = useState("");
  const nav = useNavigate();
  useEffect(() => {
    let live = true;
    const load = () =>
      api<Run>("/runs/" + runId)
        .then((r) => {
          if (live) setRun(r);
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    void load();
    const timer = setInterval(() => void load(), 2500);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [runId]);
  if (error) return <div className="error">{error}</div>;
  if (!run) return <div className="loading">Loading execution…</div>;
  const report = run.report;
  return (
    <>
      <Link
        className="text-link back"
        to={run.monitor_id ? "/monitors/" + run.monitor_id : "/runs"}
      >
        <ArrowLeft size={16} />
        Back to history
      </Link>
      <PageTitle
        title="Research execution"
        text={date(run.created_at) + " · " + run.id}
        action={
          <div className="row">
            <Badge
              tone={
                run.status.startsWith("completed")
                  ? "green"
                  : active(run)
                    ? "amber"
                    : ""
              }
            >
              {run.status.replaceAll("_", " ")}
            </Badge>
            {active(run) ? (
              <button
                className="danger"
                disabled={busy}
                onClick={() =>
                  void act(`/runs/${run.id}/cancel`).catch(() => {})
                }
              >
                <Square size={14} />
                Cancel run
              </button>
            ) : (
              <button
                disabled={busy}
                onClick={() =>
                  void act(`/runs/${run.id}/retry`)
                    .then((r: Run) =>
                      nav(
                        run.monitor_id
                          ? `/monitors/${run.monitor_id}/runs/${r.id}`
                          : `/runs/${r.id}`,
                      ),
                    )
                    .catch(() => {})
                }
              >
                <RefreshCw size={14} />
                Run again
              </button>
            )}
          </div>
        }
      />
      {run.error && <div className="error">{run.error}</div>}
      {report ? (
        <>
          <div className="summary-grid">
            <div className="card">
              <small>MATCHED IN SNAPSHOT</small>
              <strong>{report.rows.length}</strong>
            </div>
            <div className="card">
              <small>ENTERED / EXITED</small>
              <strong>
                {report.entered.length}{" "}
                <span className="muted">/ {report.exited.length}</span>
              </strong>
            </div>
            <div className="card">
              <small>RESEARCH COVERAGE</small>
              <strong>
                {report.research.length}
                <span className="muted small-stat">
                  {" "}
                  / {report.rows.length} companies
                </span>
              </strong>
            </div>
          </div>
          <div className="card">
            <div className="row">
              <h2>Research brief</h2>
              <Badge tone="amber">{report.mode.toUpperCase()} DATA</Badge>
            </div>
            <p>
              {report.interpretation?.summary ||
                `${report.research.length} companies inspected using bounded price-history tools. ${report.comparison}.`}
            </p>
            <p className="muted">
              Comparison is limited to this top-result snapshot, not the entire
              market.
            </p>
            {report.entered.length > 0 && (
              <p className="positive">
                Entered snapshot: {report.entered.join(", ")}
              </p>
            )}
            {report.exited.length > 0 && (
              <p>Exited snapshot: {report.exited.join(", ")}</p>
            )}
          </div>
          <div className="section-heading">
            <h2>Evidence cards</h2>
            <ShieldCheck size={20} />
          </div>
          <div className="evidence-grid">
            {report.research.map((r) => (
              <article className="card evidence" key={r.symbol}>
                <Badge>{r.symbol}</Badge>
                <h3>Price history observation</h3>
                <p>{r.observation}</p>
                <div
                  className="spark"
                  aria-label={"Closing price samples for " + r.symbol}
                >
                  {r.evidence.closes.map((v, i) => (
                    <span
                      key={i}
                      style={{
                        height:
                          (v / Math.max(...r.evidence.closes)) * 100 + "%",
                      }}
                    />
                  ))}
                </div>
                <small>
                  {r.evidence.source.startsWith("https://") ? (
                    <a
                      href={r.evidence.source}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open source ↗
                    </a>
                  ) : (
                    r.evidence.source
                  )}
                </small>
              </article>
            ))}
          </div>
          {report.warnings.map((w) => (
            <div className="error" key={w}>
              {w}
            </div>
          ))}
          <div className="section-heading">
            <h2>Screening snapshot</h2>
          </div>
          <div className="card no-pad">
            <StockTable rows={report.rows} />
          </div>
        </>
      ) : (
        <div className="card empty">
          <Activity className={active(run) ? "spin" : ""} size={32} />
          <h2>
            {active(run) ? "The agent is working" : "No report was published"}
          </h2>
          <p>
            Follow each tool action below. You can stop an active run at any
            time.
          </p>
        </div>
      )}
      <div className="section-heading">
        <h2>Execution activity</h2>
        <Badge>{run.events?.length || 0} events</Badge>
      </div>
      <div className="card event-list">
        {run.events?.map((e) => (
          <div className="event" key={e.id}>
            <span className={"event-dot " + e.status} />
            <div>
              <strong>{e.tool.replaceAll("_", " ")}</strong>
              <small>
                {e.status} · {date(e.created_at)}
              </small>
            </div>
            <Badge>{e.status}</Badge>
          </div>
        ))}
        {!run.events?.length && (
          <p className="muted">
            Waiting for the worker to claim this execution.
          </p>
        )}
      </div>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
