#!/usr/bin/env bash
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
cd "$ROOT" || exit 2
rm -f "$HOME/workspace/liveval-run2-artifacts.tar"
tar -cf "$HOME/workspace/liveval-run2-artifacts.tar" \
  docs/benchmarks/v2/phase3b-validation/live-result.json \
  docs/benchmarks/v2/phase3b-validation/live-screenshots \
  2>/dev/null || true
echo "PACK2_OK"
curl -s -m 5 http://127.0.0.1:2567/health; echo
docker exec supabase_db_meta-virtual psql -U postgres -d postgres -At -c "SELECT datname FROM pg_database WHERE datname LIKE 'phase3b3_liveval%';" || true
echo "dbs-listed-above-if-any"
