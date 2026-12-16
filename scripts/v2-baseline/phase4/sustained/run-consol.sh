#!/usr/bin/env bash
# Consolidation runner (sandbox only): $1=db name, $2=out json, $3=warmup ms, $4=steady ms
set -u
ROOT="$HOME/workspace/Commonplace-liveval"
cd "$ROOT" || exit 2
DB_NAME="${1:?db name required}"
OUT="${2:?out json required}"
WARMUP="${3:-90000}"
STEADY="${4:-900000}"
bash scripts/v2-baseline/phase4/recovery/db-setup.sh "$DB_NAME" || exit 1
echo "== seed consolidation personas (disposable DB only) =="
docker exec -i supabase_db_meta-virtual psql -U postgres -d "$DB_NAME" -v ON_ERROR_STOP=1 -q -f - \
  < scripts/v2-baseline/phase4/sustained/seed-consol.sql || exit 1
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:54322/${DB_NAME}" \
  node scripts/v2-baseline/phase4/sustained/sustained-office.mjs \
    --port 2967 --commit d8affc3663d2e2a4e055fa57ddda09028b78c9ca \
    --warmup-ms "$WARMUP" --steady-ms "$STEADY" --out "$OUT"
RC=$?
echo "== drop disposable DB $DB_NAME =="
bash scripts/v2-baseline/phase4/recovery/db-teardown.sh "$DB_NAME" || echo "WARN teardown failed"
echo "CONSOL_RC=$RC db=$DB_NAME out=$OUT"
exit "$RC"
