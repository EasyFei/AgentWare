# ScreenWatch

Screen U.S. stocks in plain language, create research monitors, and review reports with supporting evidence. Includes execution history, pause/resume, and emergency stop controls.

## Quick start

Requires Python 3.12+, uv, Node.js 20+, and npm.

From the project directory:

```sh
sh start.sh
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000), create an account with a password of at least 10 characters, and try `price below 200 and market cap above 100b`. Create a monitor from the results to start a research run.

## Configuration

Demo mode runs without API keys and uses clearly labeled synthetic data. To enable AI summaries or live market data, copy `.env.example` to `.env` at the project root and configure `OPENAI_API_KEY` or `ALLOW_LIVE_DATA=true`. Restart the backend after changing configuration.

Run one backend process. Market research only; no trade execution.
