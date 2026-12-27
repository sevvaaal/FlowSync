#!/bin/sh
# Starts the version with a server and a database, for development.
# Optional: PYTHON=/path/to/python PORT=8001 backend/start.sh
set -e
cd "$(dirname "$0")/.."
PORT="${PORT:-8001}"

new_enough() { "$1" -c 'import sys; sys.exit(sys.version_info < (3, 11))' 2>/dev/null; }
if [ -z "$PYTHON" ]; then
  for candidate in python3 python3.14 python3.13 python3.12 python3.11; do
    if new_enough "$candidate"; then PYTHON="$candidate"; break; fi
  done
fi
if [ -z "$PYTHON" ] || ! new_enough "$PYTHON"; then
  echo "FlowSync needs Python 3.11 or newer." >&2
  exit 1
fi
command -v npm >/dev/null || { echo "FlowSync needs Node.js 22 or newer." >&2; exit 1; }

[ -d backend/.venv ] || "$PYTHON" -m venv backend/.venv
backend/.venv/bin/pip install -q --disable-pip-version-check -r backend/requirements.txt
(
  cd frontend
  # Install again when the package list changed since the last time.
  [ node_modules/.package-lock.json -nt package-lock.json ] || npm ci --silent
  npm run build --silent
)
echo "FlowSync server version: http://localhost:$PORT"
cd backend && exec .venv/bin/uvicorn app.main:create_app --factory --host 127.0.0.1 --port "$PORT" --log-level warning
