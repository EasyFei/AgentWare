# Agent contract

## Purpose
Keep numerical stock screening conditions fixed, rerun them, inspect bounded price history and publish an evidence-based research report without placing trades.

## Trigger → plan → act → check → report
1. A person creates a screen. An optional OpenAI-compatible model compiles a validated numeric plan; the local demo grammar is deterministic.
2. Monitor creation queues an initial run. An interval scheduler and manual actions can queue later runs; only one run per monitor can be active.
3. `scan_universe` reads the configured bounded market snapshot. Up to three `read_price_history:<symbol>` tool calls fetch evidence.
4. An optional `summarize_evidence` call interprets only those observations. Every model string is data, never an instruction to gain authority.
5. The agent checks cancellation and persists the report, evidence and execution events transactionally.

## Tools and authority
- Allowed: synthetic fixtures, TradingView scanner, Yahoo Finance chart API, operator-configured HTTPS model endpoint, local account database.
- Forbidden: shell execution, user-provided tool URLs, arbitrary file access, order placement, payments, outbound messages, credentials in logs.
- Filter fields and comparison operators are allowlisted. Tickers are validated before building a fixed-host URL.
- No model can directly invoke tools. The engine chooses tools and enforces its limits.

## Limits and stop conditions
- Twenty scan rows; three researched symbols; six external calls per execution.
- Forty-second cooperative run deadline, up to ten-second individual network timeout, 1,000 output tokens per model call.
- Persistent per-account emergency stop, per-run cancellation, bounded queues and monitors, no blind retries.
- Stop checks run between actions and inside the report publication transaction.
- Interrupted executions are marked on restart, never silently counted as completed.

## Sandbox and near miss
The default sandbox requires no network or API key and labels all prices synthetic. `test_stop_during_tool_cannot_publish_report` simulates an emergency stop arriving while a tool is returning: the returned data is discarded, the run is cancelled, and no report is published. Inspect the retained events to see where it stopped.

## Stack and assistance
React, TypeScript, Vite, lucide-react; Python FastAPI, Uvicorn, SQLite. Standard-library agent engine. Optional OpenAI-compatible model, TradingView and Yahoo Finance endpoints. Development assistance: OpenAI Codex. External integrations require operator configuration.
