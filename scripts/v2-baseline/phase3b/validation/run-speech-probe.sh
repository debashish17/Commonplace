#!/usr/bin/env bash
# V2-3B live validation — bounded speech-recognition support probe (sandbox).
set -u
ROOT="${1:-$HOME/workspace/Commonplace-liveval}"
cd "$ROOT" || exit 2
mkdir -p docs/benchmarks/v2/phase3b-validation
node scripts/v2-baseline/phase3b/spoken/speech-probe.mjs \
  --wav "$HOME/workspace/spoken-clips/probe.wav" \
  --out docs/benchmarks/v2/phase3b-validation/speech-probe.json \
  --wait-ms 30000
echo "SPEECH_PROBE_RC=$?"
