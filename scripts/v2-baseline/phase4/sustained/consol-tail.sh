#!/usr/bin/env bash
set -u
LOG="${1:-$HOME/workspace/liveval-main.log}"
grep -E "\[check\]|\[sustained\]|CONSOL_RC|DB_DROPPED|FATAL" "$LOG" | tail -25
echo "--- procs ---"
ps aux | grep -E 'sustained-office' | grep -v grep || echo "no sustained proc"
curl -s -m 5 http://127.0.0.1:2567/health; echo
