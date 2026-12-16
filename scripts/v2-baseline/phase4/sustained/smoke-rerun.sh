#!/usr/bin/env bash
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
cd "$ROOT" || exit 2
OUTDIR=docs/benchmarks/v2/phase4-sustained/consolidation-d8affc3
if [ -f "$OUTDIR/smoke.json" ]; then mv "$OUTDIR/smoke.json" "$OUTDIR/smoke-attempt3.json"; fi
bash "$HOME/workspace/consol-run.sh" phase4_recovery_pre301 "$OUTDIR/smoke.json" 20000 60000
