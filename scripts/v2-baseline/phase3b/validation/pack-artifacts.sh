#!/usr/bin/env bash
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
cd "$ROOT" || exit 2
mkdir -p mailbox validation-exchange/markers validation-exchange/grants
rm -f "$HOME/workspace/liveval-artifacts.tar"
tar -cf "$HOME/workspace/liveval-artifacts.tar" \
  docs/benchmarks/v2/phase3b-validation/preflight-result.json \
  docs/benchmarks/v2/phase3b-validation/speech-probe.json \
  docs/benchmarks/v2/phase3b-validation/screenshots \
  2>/dev/null || true
# clips generation uses the sandbox checkout's copies; run it from there.
node scripts/v2-baseline/phase3b/validation/make-live-clips.mjs --out "$HOME/workspace/liveval-clips"
echo "PACK_OK"
ls -la "$HOME/workspace/liveval-artifacts.tar" "$HOME/workspace/liveval-clips"
