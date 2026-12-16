#!/usr/bin/env bash
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
cd "$ROOT" || exit 2
SECRET="$(python3 -c 'import secrets; print(secrets.token_hex(32))')"
setsid nohup env PORT=3826 AUTH_MODE=dev NODE_ENV=development V2_ENABLED=1 \
  WS_PING_RELAXED=1 ALLOWED_ORIGINS="http://127.0.0.1:5816" \
  LLM_API_KEY="" LLM_MODEL="muse-ember-1.1" \
  LIVEKIT_URL="http://127.0.0.1:9" LIVEKIT_API_KEY="liveval-admission-test-key" LIVEKIT_API_SECRET="$SECRET" \
  VALIDATION_MAILBOX_DIR="$ROOT/mailbox" \
  node --import ./apps/server/node_modules/tsx/dist/loader.mjs \
  scripts/v2-baseline/phase3b/validation/validation-server.mts \
  > "$HOME/workspace/liveval-repro-server.log" 2>&1 < /dev/null &
echo $! > "$HOME/workspace/liveval-repro.pid"
for _ in $(seq 1 60); do
  if curl -fs "http://127.0.0.1:3826/health" >/dev/null 2>&1; then break; fi
  sleep 1
done
curl -s http://127.0.0.1:3826/health; echo
echo "--- token without zone presence (403=calls on, 503=calls off) ---"
curl -s -w "\nHTTP %{http_code}\n" -X POST "http://127.0.0.1:3826/calls/token" \
  -H "Content-Type: application/json" -H "Authorization: Bearer dev:Maya" \
  -d '{"zoneId":"project_room"}'
PID="$(cat "$HOME/workspace/liveval-repro.pid")"
kill "$PID" 2>/dev/null || true
sleep 1
kill -9 "$PID" 2>/dev/null || true
echo "repro server stopped"
