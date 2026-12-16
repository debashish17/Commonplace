#!/usr/bin/env bash
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
cd "$ROOT" || exit 2
sed -i 's/\r$//' scripts/v2-baseline/phase3b/validation/run-diag.sh 2>/dev/null || true
mkdir -p docs/benchmarks/v2/phase3b-validation/live-screenshots
cp docs/benchmarks/v2/phase3b-validation/live-result.json \
   docs/benchmarks/v2/phase3b-validation/live-attempt1-preconnect-abort.json 2>/dev/null || true
rm -f "$HOME/workspace/liveval-live-artifacts.tar"
tar -cf "$HOME/workspace/liveval-live-artifacts.tar" \
  docs/benchmarks/v2/phase3b-validation/live-attempt1-preconnect-abort.json \
  docs/benchmarks/v2/phase3b-validation/diag-admission.json \
  docs/benchmarks/v2/phase3b-validation/live-screenshots \
  docs/benchmarks/v2/phase3b-spoken/hosted-usage-ledger.json \
  2>/dev/null || true
echo "PACK_LIVE_OK"
cat docs/benchmarks/v2/phase3b-spoken/hosted-usage-ledger.json
curl -s -m 5 http://127.0.0.1:2567/health; echo
ps aux | grep -E 'live-run|diag-admission|validation-server' | grep -v grep || echo "no liveval procs"
