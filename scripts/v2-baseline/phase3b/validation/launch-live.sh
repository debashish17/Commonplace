#!/usr/bin/env bash
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
cd "$ROOT" || exit 2
find scripts/v2-baseline/phase3b -name '*.sh' -exec sed -i 's/\r$//' {} +
mkdir -p "$ROOT/mailbox" "$ROOT/validation-exchange/markers" "$ROOT/validation-exchange/grants"
rm -f "$ROOT/validation-exchange/markers/session.json" "$ROOT/validation-exchange/grants/grants.json" "$ROOT/validation-exchange/preloaded.json"
export COMMONPLACE_HOSTED_ALLOWANCE_MINUTES_PER_PARTICIPANT=12.4
setsid nohup bash scripts/v2-baseline/phase3b/validation/run-live.sh > "$HOME/workspace/liveval-run.log" 2>&1 < /dev/null &
echo "launched live pid=$!"
sleep 3
tail -5 "$HOME/workspace/liveval-run.log" || true
