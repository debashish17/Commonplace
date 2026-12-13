#!/usr/bin/env bash
# Phase 4A.3 sandbox cleanup (run inside the Docker Cloud sandbox):
# drops only the guarded disposable DB, stops only processes belonging
# to the isolated checkout, and removes the checkout + transfer zip.
# The pre-existing demo trees/containers are never touched.
set -u
CHECKOUT="$HOME/workspace/phase4-recovery-924f799"
if [ -f "$CHECKOUT/scripts/v2-baseline/phase4/recovery/db-teardown.sh" ]; then
  bash "$CHECKOUT/scripts/v2-baseline/phase4/recovery/db-teardown.sh" phase4_recovery_db || true
fi
for p in /proc/[0-9]*/cmdline; do
  if grep -aq "phase4-recovery-924f799" "$p" 2>/dev/null; then
    pid="$(basename "$(dirname "$p")")"
    if [ "$pid" != "$$" ]; then
      echo "stopping leftover checkout process $pid"
      kill "$pid" 2>/dev/null || true
    fi
  fi
done
sleep 1
rm -rf "$CHECKOUT" "$HOME/workspace/phase4-924f799.zip"
echo "CLEANUP_DONE"
docker ps --format "{{.Names}} {{.Status}}" | head -15
