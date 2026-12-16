#!/usr/bin/env bash
grep -E "\[http\]|calls_off|token" "$HOME/workspace/liveval-run.log" | head -30
echo "--- tail ---"
tail -25 "$HOME/workspace/liveval-run.log"
