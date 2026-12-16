#!/usr/bin/env bash
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
cd "$ROOT" || exit 2
find scripts/v2-baseline/phase3b -name '*.sh' -exec sed -i 's/\r$//' {} +
mkdir -p "$ROOT/mailbox" "$ROOT/validation-exchange/markers" "$ROOT/validation-exchange/grants"
rm -f "$ROOT/validation-exchange/markers/session.json" "$ROOT/validation-exchange/grants/grants.json" "$ROOT/validation-exchange/preloaded.json"
# Retest (301cd6a): baseline 8.21 + planned 5 = 13.21 cumulative cap.
export COMMONPLACE_HOSTED_ALLOWANCE_MINUTES_PER_PARTICIPANT="${COMMONPLACE_HOSTED_ALLOWANCE_MINUTES_PER_PARTICIPANT:-13.21}"
export VALIDATION_DB="${VALIDATION_DB:-phase3b3_livevalrun2}"
export VALIDATION_OUT_DIR="${VALIDATION_OUT_DIR:-docs/benchmarks/v2/phase3b-validation/retest-301cd6a}"
setsid nohup bash scripts/v2-baseline/phase3b/validation/run-live.sh > "$HOME/workspace/liveval-run.log" 2>&1 < /dev/null &
echo "launched live pid=$!"
sleep 3
tail -5 "$HOME/workspace/liveval-run.log" || true
