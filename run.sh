#!/bin/sh
# Open Model Chat launcher: builds the UI on first run, then starts the app.
# Usage: ./run.sh [--backend URL] [--model ID] [--workspace DIR] [--port N]
set -e
cd "$(dirname "$0")"
if [ ! -f web/dist/index.html ]; then
  echo "Building the UI (first run only)…"
  (cd web && npm install --no-audit --no-fund && npm run build)
fi
PY="${PYTHON:-python3}"
( sleep 1.5; command -v open >/dev/null && open "http://127.0.0.1:${OMC_PORT:-8765}" || command -v xdg-open >/dev/null && xdg-open "http://127.0.0.1:${OMC_PORT:-8765}" ) >/dev/null 2>&1 &
exec "$PY" app.py "$@"
