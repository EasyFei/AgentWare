#!/usr/bin/env sh
set -eu
cd "$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
command -v uv >/dev/null 2>&1 || { echo "Please install uv before starting ScreenWatch." >&2; exit 1; }
command -v npm >/dev/null 2>&1 || { echo "Please install Node.js 20+ and npm before starting ScreenWatch." >&2; exit 1; }
npm --prefix frontend ci --no-audit --no-fund
npm --prefix frontend run build
cd backend
uv sync --locked
exec uv run --no-sync uvicorn app.main:app --host 127.0.0.1 --port "${SCREENWATCH_PORT:-8000}"
