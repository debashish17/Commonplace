#!/usr/bin/env bash
# Validation sandbox helper (transferred once, invoked with a subcommand).
set -u
CMD="${1:-health}"
LOG="$HOME/workspace/liveval-preflight.log"
LIVELOG="$HOME/workspace/liveval-run.log"
case "$CMD" in
  health) curl -s -m 5 http://127.0.0.1:2567/health; echo ;;
  tail) tail -30 "$LOG" ;;
  tail-live) tail -40 "$LIVELOG" ;;
  procs) ps aux | grep -E 'preflight|live-run|validation-server|vite' | grep -v grep | head -20 ;;
  clips) ls -la "$HOME/workspace/liveval-clips" 2>/dev/null || echo no-liveval-clips ;;
  mailbox) ls -la "$HOME/workspace/Commonplace-liveval/mailbox" 2>/dev/null || echo no-mailbox ;;
  mailbox-list) ls "$HOME/workspace/Commonplace-liveval/mailbox" 2>/dev/null || true ;;
  exchange-list) ls "$HOME/workspace/Commonplace-liveval/validation-exchange" 2>/dev/null || true ;;
  markers-list) ls "$HOME/workspace/Commonplace-liveval/validation-exchange/markers" 2>/dev/null || true ;;
  grants-list) ls "$HOME/workspace/Commonplace-liveval/validation-exchange/grants" 2>/dev/null || true ;;
  exchange-clean) rm -rf "$HOME/workspace/Commonplace-liveval/validation-exchange" "$HOME/workspace/Commonplace-liveval/mailbox"; echo exchange-cleaned ;;
  liveprocs) ps aux | grep -E 'live-run|validation-server|vite' | grep -v grep | head -20 ;;
  grants) ls -la "$HOME/workspace/liveval-grants" 2>/dev/null || echo no-grants ;;
  marker) cat "$HOME/workspace/liveval-preloaded.json" 2>/dev/null || echo no-marker ;;
  *) echo "unknown cmd $CMD" ;;
esac
