#!/usr/bin/env bash
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
cd "$ROOT" || exit 2
find scripts/v2-baseline/phase3b -name '*.sh' -exec sed -i 's/\r$//' {} +
echo "lf-fixed"
setsid nohup bash scripts/v2-baseline/phase3b/validation/run-preflight.sh > "$HOME/workspace/liveval-preflight.log" 2>&1 < /dev/null &
echo "launched pid=$!"
sleep 3
tail -8 "$HOME/workspace/liveval-preflight.log" || true
