#!/usr/bin/env bash
# Phase 4A.3 isolated database setup (run inside the Docker Cloud sandbox):
# creates a NEW disposable database in the already-running sandbox-local
# Supabase instance (demo database untouched), applies the auth stub, ALL
# current migrations in order, and the demo seed rows. DB name is guarded:
# it must match phase4_recovery_* so this script can never drop/reset a
# pre-existing database.
#
#   bash scripts/v2-baseline/phase4/recovery/db-setup.sh [db_name] [container]
# Defaults: phase4_recovery_db / supabase_db_meta-virtual
set -u
DB_NAME="${1:-phase4_recovery_db}"
CONTAINER="${2:-supabase_db_meta-virtual}"
case "$DB_NAME" in
  phase4_recovery_*) ;;
  *) echo "refusing non-disposable db name: $DB_NAME"; exit 2 ;;
esac
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
cd "$ROOT" || exit 2

run_psql() { # run_psql <db> <file>
  docker exec -i "$CONTAINER" psql -U postgres -d "$1" -v ON_ERROR_STOP=1 -q -f - < "$2"
}

echo "== drop-if-exists + create $DB_NAME in $CONTAINER =="
docker exec "$CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q \
  -c "DROP DATABASE IF EXISTS $DB_NAME" \
  -c "CREATE DATABASE $DB_NAME" || exit 1

echo "== auth stub =="
run_psql "$DB_NAME" "$HERE/auth-stub.sql" || exit 1

echo "== migrations =="
fail=0
for f in supabase/migrations/*.sql; do
  if run_psql "$DB_NAME" "$f"; then
    echo "applied $f"
  else
    echo "FAILED $f"; fail=1; break
  fi
done
[ "$fail" = 0 ] || exit 1

echo "== seed =="
run_psql "$DB_NAME" "$HERE/seed-isolated.sql" || exit 1

echo "== verify =="
docker exec "$CONTAINER" psql -U postgres -d "$DB_NAME" -At -c "
SELECT 'tables=' || count(*) FROM information_schema.tables WHERE table_schema='public';
SELECT 'meetings_client_request_id=' || count(*) FROM information_schema.columns
  WHERE table_name='meetings' AND column_name='client_request_id';
SELECT 'proposed_expected_revision=' || count(*) FROM information_schema.columns
  WHERE table_name='proposed_changes' AND column_name='expected_revision';
SELECT 'indexing_jobs=' || count(*) FROM information_schema.tables
  WHERE table_name='indexing_jobs';
SELECT 'seed_projects=' || count(*) FROM public.projects WHERE id='ac0e0003-0003-4003-8003-000000000003';
SELECT 'seed_memberships=' || count(*) FROM public.memberships WHERE workspace_id='northwind-demo';
SELECT 'migration_files=' || $(ls supabase/migrations/*.sql | wc -l);
" || exit 1
echo "DB_SETUP_OK db=$DB_NAME"
