#!/usr/bin/env bash
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
cd "$ROOT" || exit 2
node scripts/v2-baseline/phase3b/validation/diag-admission.mjs --out docs/benchmarks/v2/phase3b-validation/diag-admission.json
echo "DIAG_RC=$?"
