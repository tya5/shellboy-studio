#!/usr/bin/env bash
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
MAIN=${STUDIO259_MAIN_ROOT:?Set STUDIO259_MAIN_ROOT to the detached main web/ directory}
main_log=$(mktemp)
candidate_log=$(mktemp)
(cd "$MAIN" && exec ./node_modules/.bin/vite --host 127.0.0.1 --port 5184 --strictPort) >"$main_log" 2>&1 & main_pid=$!
(cd "$ROOT/web" && exec ./node_modules/.bin/vite --host 127.0.0.1 --port 5183 --strictPort) >"$candidate_log" 2>&1 & candidate_pid=$!
cleanup() {
  kill "$candidate_pid" "$main_pid" 2>/dev/null || true
  wait "$candidate_pid" 2>/dev/null || true
  wait "$main_pid" 2>/dev/null || true
  rm -f "$main_log" "$candidate_log"
}
trap cleanup EXIT INT TERM
ready() {
  local url=$1
  for _ in $(seq 1 100); do
    curl -fsS "$url" >/dev/null 2>&1 && return 0
    sleep 0.1
  done
  return 1
}
ready http://127.0.0.1:5184/ || { cat "$main_log"; exit 1; }
ready http://127.0.0.1:5183/ || { cat "$candidate_log"; exit 1; }
cd "$ROOT"
STUDIO259_MAIN_ROOT="$MAIN" node docs/design/259-thread-children/capture.mjs
cd docs/design/259-thread-children
shasum -a 256 shots/*.png > SHA256SUMS
shasum -a 256 -c SHA256SUMS
