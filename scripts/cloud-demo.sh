#!/usr/bin/env bash
# Invoked over sbx exec. Only the already-provisioned Commonplace demo is managed.
set -euo pipefail
umask 077
host="${1:?missing cloud hostname}"
api=2567
web=5173
bind=0.0.0.0
origin="https://$api-$host"
if [[ "${2:-}" == "--isolated" ]]; then
  api=3594
  web=5594
  bind=127.0.0.1
  origin="http://127.0.0.1:$api"
fi
cd "$HOME/workspace/Commonplace-dec12"
test -f apps/server/src/index.ts && test -f apps/web/index.html || exit 2
state="$HOME/.cache/commonplace-$api"
mkdir -p "$state"
exec 9>"$state/start.lock"
flock -w 60 9
api_ok() {
  curl -fsS --max-time 3 "http://127.0.0.1:$api/health" 2>/dev/null |
    node -e 'try { const h=JSON.parse(require("fs").readFileSync(0)); process.exit(h.ok && h.authMode==="dev" ? 0 : 1) } catch { process.exit(1) }'
}
web_ok() {
  curl -fsS --max-time 3 "http://127.0.0.1:$web/" 2>/dev/null | grep 'id="root"' >/dev/null
}
start_if_down() {
  local name="$1" check="$2" pid
  shift 2
  if "$check"; then echo "$name already healthy"; return; fi
  nohup env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 "$@" \
    9>&- </dev/null >"$state/$name.log" 2>&1 &
  pid=$!
  echo "$pid" >"$state/$name.pid"
  for ((i=0; i<40; i++)); do
    kill -0 "$pid" 2>/dev/null || break
    if "$check"; then echo "$name started"; return; fi
    sleep 1
  done
  echo "$name failed readiness. Inspect $state/$name.log inside Docker." >&2
  return 1
}
# Never automatically renew a paid model budget or load local/hosted secrets.
start_if_down api api_ok PORT="$api" AUTH_MODE=dev NODE_ENV=development \
  V2_ENABLED=1 HISTORICAL_FIXTURE=1 WS_PING_RELAXED=1 \
  node --import ./apps/server/node_modules/tsx/dist/loader.mjs apps/server/src/index.ts
cd apps/web
start_if_down web web_ok VITE_API=http VITE_SERVER_URL="$origin" \
  __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS="$web-$host" \
  node node_modules/vite/bin/vite.js --host "$bind" --port "$web" --strictPort
curl -fsS --max-time 4 "http://127.0.0.1:$api/health" |
  node -e 'const {llm,calls}=JSON.parse(require("fs").readFileSync(0));console.log("Model:",llm,"Calls:",calls)'
echo "Visible CPUs: $(nproc)"
free -m | head -2
