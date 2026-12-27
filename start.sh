#!/bin/sh
# Opens FlowSync at http://localhost:8000. Optional: PORT=8080 ./start.sh
set -e
cd "$(dirname "$0")"
PORT="${PORT:-8000}"
command -v python3 >/dev/null || { echo "Python 3 is missing. Open prototype/index.html instead: it is the same app." >&2; exit 1; }
echo "FlowSync: http://localhost:$PORT"
exec python3 -m http.server "$PORT" --bind 127.0.0.1 --directory prototype
