#!/usr/bin/env bash
# Phase 4A.3 populated-browser measurement sequence. Run from a clean
# checkout of the measured commit in the Docker Cloud sandbox:
#
#   BENCH_COMMIT=<sha> bash scripts/v2-baseline/phase4/populated-browser/run.sh
#
# Smoke override: POPULATED_WINDOW_S=8 bash .../run.sh
# Everything runs on loopback inside the sandbox on isolated ports
# (server 3467, web preview 5473, chrome debug 9641 by default). The harness
# spawns and cleans up its own server + preview versions; the shared demo
# (published 2567/5173) is never touched — its health is recorded before/after.
set -uo pipefail

SERVER_PORT="${SERVER_PORT:-3467}"
WEB_PORT="${WEB_PORT:-5473}"
DEBUG_PORT="${DEBUG_PORT:-9641}"
WINDOW_S="${POPULATED_WINDOW_S:-25}"
COMMIT="${BENCH_COMMIT:-unknown}"
OUT="${OUT:-docs/benchmarks/v2/phase4-populated-browser/populated-browser.json}"

echo "=== populated-browser commit=$COMMIT window=${WINDOW_S}s server=:$SERVER_PORT web=:$WEB_PORT ==="
node --version; nproc; free -m | head -2 || true
curl -fsS -m 3 http://127.0.0.1:2567/health || echo "(demo health not reachable before run)"

echo "=== install (frozen) ==="
pnpm install --frozen-lockfile > /tmp/populated-install.log 2>&1 || { tail -30 /tmp/populated-install.log; exit 2; }

echo "=== builds ==="
pnpm --filter @office/server build > /tmp/populated-build-server.log 2>&1 || { tail -30 /tmp/populated-build-server.log; exit 2; }
VITE_SERVER_URL="http://127.0.0.1:$SERVER_PORT" pnpm --filter @office/web build > /tmp/populated-build-web.log 2>&1 \
  || { tail -30 /tmp/populated-build-web.log; exit 2; }
echo "builds ok"

echo "=== populated-browser measurement ==="
node scripts/v2-baseline/phase4/populated-browser/populated-browser.mjs \
  --server-port "$SERVER_PORT" --web-port "$WEB_PORT" --debug-port "$DEBUG_PORT" \
  --window-s "$WINDOW_S" --commit "$COMMIT" --out "$OUT"
echo "harness exit=$?"

echo "=== post-run probes ==="
curl -fsS -m 3 http://127.0.0.1:2567/health || echo "(demo health not reachable after run)"
curl -fsS -m 2 -o /dev/null -w 'demo web %{http_code}\n' http://127.0.0.1:5173/ || echo "(demo web not reachable)"
curl -fsS -m 2 http://127.0.0.1:$SERVER_PORT/health 2>/dev/null && echo "WARNING bench server still up" || echo "bench server port free"
ls -la "$(dirname "$OUT")" "$(dirname "$OUT")/shots" 2>/dev/null || true
