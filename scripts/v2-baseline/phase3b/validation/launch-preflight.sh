#!/usr/bin/env bash
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
cd "$ROOT" || exit 2
cp scripts/v2-baseline/phase3b/validation/setup-cloud.sh /tmp/x 2>/dev/null || true
setsid nohup bash scripts/v2-baseline/phase3b/validation/run-preflight.sh > "$HOME/workspace/liveval-preflight.log" 2>&1 < /dev/null &
echo "launched preflight pid=$!"
sleep 2
tail -5 "$HOME/workspace/liveval-preflight.log" || true
