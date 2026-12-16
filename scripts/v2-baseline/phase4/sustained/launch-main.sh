#!/usr/bin/env bash
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
cd "$ROOT" || exit 2
setsid nohup bash "$HOME/workspace/consol-run.sh" phase4_recovery_main301 \
  docs/benchmarks/v2/phase4-sustained/consolidation-d8affc3/sustained.json 90000 900000 \
  > "$HOME/workspace/liveval-main.log" 2>&1 < /dev/null &
echo "main pid=$!"
sleep 3
tail -5 "$HOME/workspace/liveval-main.log" || true
