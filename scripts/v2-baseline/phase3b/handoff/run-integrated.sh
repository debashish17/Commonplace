#!/usr/bin/env bash
# V2-3B.3 integrated transport proof runner (sandbox only).
# Builds nothing; assumes: disposable DB from db-setup.sh exists, the
# server is built (pnpm --filter @office/server build), and this file's
# verify-handoff.mts is copied into apps/server/. Starts the real
# server on an isolated port, runs phase `main`, restarts the server
# process on the same DB, runs phase `restart`, and cleans up its own
# process. The database password is read from the sandbox Supabase
# container env in-process and never printed.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
cd "$ROOT" || exit 2
PORT="${HANDOFF_PORT:-2671}"
DB_NAME="${1:-phase3b3_handoff}"
PW="$(docker exec supabase_db_meta-virtual printenv POSTGRES_PASSWORD)"
export DATABASE_URL="postgresql://postgres:${PW}@127.0.0.1:54322/${DB_NAME}"
export SUPABASE_URL="http://127.0.0.1:54321"
export SUPABASE_ANON_KEY="x" SUPABASE_SERVICE_ROLE_KEY="x"
export AUTH_MODE="dev" PORT="$PORT"
export STATE_FILE="/tmp/3b3-state.json"
LOG="/tmp/3b3-server.log"
PIDFILE="/tmp/3b3-server.pid"

# @colyseus/sdk is a web-workspace dep; link it for the verifier copy.
if [ ! -e apps/server/node_modules/@colyseus/sdk ]; then
  ln -sfn ../../../../apps/web/node_modules/@colyseus/sdk apps/server/node_modules/@colyseus/sdk
fi

start_server() {
  node apps/server/dist/index.js > "$LOG" 2>&1 &
  echo $! > "$PIDFILE"
  for _ in $(seq 1 90); do
    if curl -fs "http://127.0.0.1:$PORT/health" > /dev/null 2>&1; then return 0; fi
    sleep 1
  done
  echo "server did not become healthy; log tail:"
  tail -20 "$LOG"
  return 1
}
stop_server() {
  if [ -f "$PIDFILE" ]; then
    kill "$(cat "$PIDFILE")" 2>/dev/null
    sleep 1
    kill -9 "$(cat "$PIDFILE")" 2>/dev/null
    rm -f "$PIDFILE"
  fi
}
trap stop_server EXIT

cp scripts/v2-baseline/phase3b/handoff/verify-handoff.mts apps/server/verify-handoff.mts

start_server || exit 2
(cd apps/server && pnpm exec tsx verify-handoff.mts main)
MAIN_RC=$?
stop_server

start_server || exit 2
(cd apps/server && pnpm exec tsx verify-handoff.mts restart)
RESTART_RC=$?
stop_server
trap - EXIT

echo "HANDOFF_INTEGRATED main=$MAIN_RC restart=$RESTART_RC"
[ "$MAIN_RC" = 0 ] && [ "$RESTART_RC" = 0 ]
