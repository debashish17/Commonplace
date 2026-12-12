#!/usr/bin/env bash
# Phase 4 (V2-4A.1) full measurement sequence. Run from a clean checkout of
# the measured commit with dependencies installed, in an isolated sandbox:
#
#   pnpm install --frozen-lockfile
#   BENCH_COMMIT=<sha> bash scripts/v2-baseline/phase4/run-all.sh
#
# Everything runs on loopback inside the sandbox on isolated ports
# (server 3467, web preview 5473 by default). Servers are started with a
# constructed environment (env -i: no DATABASE_URL, no LLM_API_KEY -> the
# in-memory repo + deterministic FixtureLlm). No hosted/demo port is touched.
#
# Smoke override: BENCH_LEVELS="10" BENCH_REPEATS="1" BENCH_DURATION_S=8
set -uo pipefail

OUT="${OUT:-artifacts/phase4}"
SERVER_PORT="${SERVER_PORT:-3467}"
WEB_PORT="${WEB_PORT:-5473}"
DURATION_S="${BENCH_DURATION_S:-20}"
LEVELS="${BENCH_LEVELS:-10 25 50 100}"
REPEATS="${BENCH_REPEATS:-1 2}"
COMMIT="${BENCH_COMMIT:-unknown}"
mkdir -p "$OUT"

PIDS=()
cleanup() {
  for pid in "${PIDS[@]:-}"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null
  done
}
trap cleanup EXIT

wait_health() {
  local port="$1" tries=60
  for _ in $(seq 1 "$tries"); do
    curl -fsS -m 2 "http://127.0.0.1:$port/health" >/dev/null 2>&1 && return 0
    sleep 0.5
  done
  echo "health wait failed on :$port" >&2
  return 1
}

start_server() {
  # $1 = extra env (e.g. V2_ENABLED=1), rest abandoned; constructed env only.
  local extra="$1"
  (cd "$(pwd)" && exec env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 \
    NODE_ENV=development AUTH_MODE=dev PORT="$SERVER_PORT" GIT_COMMIT="$COMMIT" \
    $extra node apps/server/dist/index.js >"$OUT/server-on-$SERVER_PORT.log" 2>&1) &
  PIDS+=($!)
  wait_health "$SERVER_PORT"
}

stop_server() {
  for pid in "${PIDS[@]:-}"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null
  done
  PIDS=()
  sleep 1
}

echo "=== phase4 run-all commit=$COMMIT levels=$LEVELS repeats=$REPEATS duration=${DURATION_S}s out=$OUT ==="
node --version; nproc; free -m | head -2 || true

echo "=== stats unit test ==="
node --test scripts/v2-baseline/phase4/stats.test.mjs || echo "stats test FAILED (see above)"

echo "=== builds ==="
pnpm --filter @office/server build >"$OUT/build-server.log" 2>&1 || { echo "server build FAILED"; cat "$OUT/build-server.log"; exit 2; }
VITE_SERVER_URL="http://127.0.0.1:$SERVER_PORT" pnpm --filter @office/web build >"$OUT/build-web.log" 2>&1 \
  || { echo "web build FAILED"; cat "$OUT/build-web.log"; exit 2; }
echo "builds ok"

echo "=== connected-client ladder (idle + moving, fresh server per scenario) ==="
for r in $REPEATS; do
  for n in $LEVELS; do
    for mode in idle moving; do
      label="clients${n}-${mode}-r${r}"
      echo "--- $label ---"
      node scripts/v2-baseline/phase4/run-scenario.mjs \
        --clients "$n" --mode "$mode" --label "$label" --port "$SERVER_PORT" \
        --duration-s "$DURATION_S" --commit "$COMMIT" \
        --out "$OUT/${label}.json" \
        || echo "$label exit=$? (artifact may still exist)"
    done
  done
done

echo "=== AI fixture stages, standalone (V2_ENABLED=1, fixture llm) ==="
start_server "V2_ENABLED=1" || exit 2
node scripts/v2-baseline/phase4/ai-fixture.mjs \
  --base-url "http://127.0.0.1:$SERVER_PORT" --commit "$COMMIT" \
  --out "$OUT/ai-fixture-standalone.json" || echo "ai standalone exit=$?"
stop_server

echo "=== AI fixture stages under 50 moving clients ==="
start_server "V2_ENABLED=1" || exit 2
START_AT=$(( $(date +%s%3N) + 8000 ))
node scripts/v2-baseline/phase4/load-clients.mjs --url "http://127.0.0.1:$SERVER_PORT" \
  --clients 25 --start-index 0 --mode moving --start-at "$START_AT" --duration-ms 35000 \
  --out "$OUT/ai-concurrent-shard0.json" >"$OUT/ai-concurrent-shard0.log" 2>&1 &
SHARD0=$!
PIDS+=($SHARD0)
node scripts/v2-baseline/phase4/load-clients.mjs --url "http://127.0.0.1:$SERVER_PORT" \
  --clients 25 --start-index 25 --mode moving --start-at "$START_AT" --duration-ms 35000 \
  --out "$OUT/ai-concurrent-shard1.json" >"$OUT/ai-concurrent-shard1.log" 2>&1 &
SHARD1=$!
PIDS+=($SHARD1)
sleep 12
node scripts/v2-baseline/phase4/ai-fixture.mjs \
  --base-url "http://127.0.0.1:$SERVER_PORT" --commit "$COMMIT" \
  --ask-n 20 --out "$OUT/ai-fixture-concurrent50.json" || echo "ai concurrent exit=$?"
wait "$SHARD0" "$SHARD1"
PIDS=()
stop_server

echo "=== browser samples (headless Chromium, SOFTWARE renderer) ==="
start_server "" || exit 2
(cd "$(pwd)" && pnpm --filter @office/web exec vite preview --port "$WEB_PORT" --host 127.0.0.1 \
  >"$OUT/web-preview.log" 2>&1) &
PIDS+=($!)
for _ in $(seq 1 60); do
  curl -fsS -m 2 -o /dev/null "http://127.0.0.1:$WEB_PORT/" 2>/dev/null && break
  sleep 0.5
done
node scripts/v2-baseline/phase4/browser-sample.mjs --url "http://127.0.0.1:$WEB_PORT/" \
  --pages 1 --idle-s 15 --walk-s 5 --commit "$COMMIT" \
  --out "$OUT/browser-1page.json" || echo "browser 1page exit=$?"
node scripts/v2-baseline/phase4/browser-sample.mjs --url "http://127.0.0.1:$WEB_PORT/" \
  --pages 3 --width 640 --height 360 --idle-s 10 --walk-s 0 --commit "$COMMIT" --debug-port 9551 \
  --out "$OUT/browser-3pages-640.json" || echo "browser 3pages exit=$? (1440x810 x3 did not reach ready in 180s on SwiftShader in the 2026-12-12 run)"
stop_server

echo "=== asset inventory ==="
node scripts/v2-baseline/phase4/assets-inventory.mjs --commit "$COMMIT" --out "$OUT/assets.json" || echo "assets exit=$?"

echo "=== DONE artifacts in $OUT ==="
ls -1 "$OUT"
