#!/usr/bin/env bash
# Retest (301cd6a) sandbox setup: fresh extract + overlay, LF fix, install,
# clips, then detached offline preflight into retest-301cd6a/.
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
mkdir -p "$ROOT"
tar -xf "$HOME/workspace/liveval3-head.tar" -C "$ROOT" || exit 1
tar -xf "$HOME/workspace/liveval3-overlay.tar" -C "$ROOT" || exit 1
cp "$ROOT/scripts/v2-baseline/phase3b/validation/sbxhelp.sh" "$HOME/workspace/liveval-help.sh"
find "$ROOT/scripts/v2-baseline/phase3b" -name '*.sh' -exec sed -i 's/\r$//' {} +
mkdir -p "$ROOT/mailbox" "$ROOT/validation-exchange/markers" "$ROOT/validation-exchange/grants"
cd "$ROOT" || exit 2
echo "== install =="
pnpm install --frozen-lockfile || exit 1
echo "== clips =="
node scripts/v2-baseline/phase3b/validation/make-live-clips.mjs --out "$HOME/workspace/liveval-clips" || exit 1
echo "== launch offline preflight (detached) =="
setsid nohup env VALIDATION_DB=phase3b3_livevalpre2 \
  VALIDATION_OUT_DIR=docs/benchmarks/v2/phase3b-validation/retest-301cd6a \
  bash scripts/v2-baseline/phase3b/validation/run-preflight.sh \
  > "$HOME/workspace/liveval-preflight.log" 2>&1 < /dev/null &
echo "preflight pid=$!"
sleep 3
tail -5 "$HOME/workspace/liveval-preflight.log" || true
echo "SETUP3_OK"
