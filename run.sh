#!/bin/sh
# Open Model Chat launcher: builds the UI on first run and after an update, then starts the app.
# Usage: ./run.sh [--backend URL] [--model ID] [--workspace DIR] [--port N]
set -e
cd "$(dirname "$0")"
if [ ! -f web/dist/index.html ]; then
  echo "Building the UI (first run only)…"
  (cd web && npm install --no-audit --no-fund && npm run build)
elif [ -n "$(find web/src web/index.html web/package.json -newer web/dist/index.html 2>/dev/null)" ] && command -v npm >/dev/null; then
  echo "The UI changed, building it again…"
  (cd web && npm install --no-audit --no-fund && npm run build) || echo "That didn't work, so the previous UI is used."
fi
PY="${PYTHON:-python3}"
( sleep 1.5; command -v open >/dev/null && open "http://127.0.0.1:${OMC_PORT:-8765}" || command -v xdg-open >/dev/null && xdg-open "http://127.0.0.1:${OMC_PORT:-8765}" ) >/dev/null 2>&1 &
exec "$PY" app.py "$@"
