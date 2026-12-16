#!/usr/bin/env bash
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
mkdir -p "$ROOT"
tar -xf "$HOME/workspace/liveval2-head.tar" -C "$ROOT" || exit 1
tar -xf "$HOME/workspace/liveval2-overlay.tar" -C "$ROOT" || exit 1
cp "$ROOT/scripts/v2-baseline/phase3b/validation/sbxhelp.sh" "$HOME/workspace/liveval-help.sh"
find "$ROOT/scripts/v2-baseline/phase3b" -name '*.sh' -exec sed -i 's/\r$//' {} +
mkdir -p "$ROOT/mailbox" "$ROOT/validation-exchange/markers" "$ROOT/validation-exchange/grants"
cd "$ROOT" || exit 2
echo "== install =="
pnpm install --frozen-lockfile || exit 1
echo "== clips =="
node scripts/v2-baseline/phase3b/validation/make-live-clips.mjs --out "$HOME/workspace/liveval-clips" || exit 1
echo "SETUP2_OK"
