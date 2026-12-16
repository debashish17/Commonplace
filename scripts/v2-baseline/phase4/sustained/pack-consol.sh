#!/usr/bin/env bash
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
cd "$ROOT" || exit 2
OUTDIR=docs/benchmarks/v2/phase4-sustained/consolidation-d8affc3
cp "$HOME/workspace/liveval-main.log" "$OUTDIR/sustained.log" 2>/dev/null || true
rm -f "$HOME/workspace/consol-artifacts.tar"
tar -cf "$HOME/workspace/consol-artifacts.tar" "$OUTDIR" 2>/dev/null || true
echo "PACK_CONSOL_OK"
ls -la "$OUTDIR"
curl -s -m 5 http://127.0.0.1:2567/health; echo
ss -ltnp 2>/dev/null | grep ':2967' || echo "2967 free"
