#!/usr/bin/env bash
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
tar -xf "$HOME/workspace/liveval-overlay2.tar" -C "$ROOT" || exit 1
cp "$ROOT/scripts/v2-baseline/phase3b/validation/sbxhelp.sh" "$HOME/workspace/liveval-help.sh"
find "$ROOT/scripts/v2-baseline/phase3b" -name '*.sh' -exec sed -i 's/\r$//' {} +
mkdir -p "$ROOT/mailbox" "$ROOT/validation-exchange/markers" "$ROOT/validation-exchange/grants"
echo "OVERLAY2_OK"
bash "$HOME/workspace/liveval-pack.sh"
