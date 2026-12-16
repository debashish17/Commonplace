#!/usr/bin/env bash
# Drops ONLY the disposable Phase 4A.3 database (guarded name pattern).
#   bash scripts/v2-baseline/phase4/recovery/db-teardown.sh [db_name] [container]
set -u
DB_NAME="${1:-phase4_recovery_db}"
CONTAINER="${2:-supabase_db_meta-virtual}"
case "$DB_NAME" in
  phase4_recovery_*) ;;
  *) echo "refusing to drop non-disposable db name: $DB_NAME"; exit 2 ;;
esac
docker exec "$CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q \
  -c "DROP DATABASE IF EXISTS $DB_NAME WITH (FORCE)" && echo "DB_DROPPED db=$DB_NAME"
