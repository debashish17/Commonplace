#!/usr/bin/env bash
# Mailbox plumbing dry test (sandbox): start/stop/results for the
# validation-server mailbox mode + local bridge-watch --dry.
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
PORT=3825
case "${1:-start}" in
  start)
    cd "$ROOT" || exit 2
    rm -f mailbox/request-*.json mailbox/response-*.json
    setsid nohup env PORT=$PORT AUTH_MODE=dev NODE_ENV=development V2_ENABLED=1 \
      WS_PING_RELAXED=1 ALLOWED_ORIGINS="http://127.0.0.1:5816" \
      LLM_API_KEY="" LLM_MODEL="muse-ember-1.1" \
      LIVEKIT_URL="" LIVEKIT_API_KEY="" LIVEKIT_API_SECRET="" \
      VALIDATION_MAILBOX_DIR="$ROOT/mailbox" VALIDATION_MAILBOX_TIMEOUT_MS="120000" \
      node --import ./apps/server/node_modules/tsx/dist/loader.mjs \
      scripts/v2-baseline/phase3b/validation/validation-server.mts \
      > "$HOME/workspace/liveval-mailbox-test-server.log" 2>&1 < /dev/null &
    echo $! > "$HOME/workspace/liveval-mailbox-test.pid"
    for _ in $(seq 1 60); do
      if curl -fs "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then echo "server healthy"; exit 0; fi
      sleep 1
    done
    echo "server did not become healthy"; tail -20 "$HOME/workspace/liveval-mailbox-test-server.log"; exit 1
    ;;
  post)
    curl -s -m 180 -X POST "http://127.0.0.1:$PORT/meetings" \
      -H "Content-Type: application/json" -H "Authorization: Bearer dev:Maya" \
      -d '{"zoneId":"project_room","transcript":"Maya: I suggest we move the Acme go-live to December 5, 2026.\nArjun: Confirmed. The Acme go-live moves to December 12, 2026."}'
    echo
    ;;
  stop)
    PID="$(cat "$HOME/workspace/liveval-mailbox-test.pid" 2>/dev/null || true)"
    if [ -n "$PID" ]; then kill "$PID" 2>/dev/null || true; sleep 2; kill -9 "$PID" 2>/dev/null || true; fi
    echo "stopped pid=$PID"
    tail -15 "$HOME/workspace/liveval-mailbox-test-server.log" || true
    ;;
esac
