#!/usr/bin/env bash
# V2-3B live validation preflight runner (SANDBOX ONLY).
# Creates the disposable DB (phase3b3_liveval via the existing guarded
# db-setup.sh), assembles DATABASE_URL in-process from the sandbox
# Supabase container env (never printed), runs preflight.mjs on isolated
# loopback ports, then drops the disposable DB. The shared demo and its
# database are never touched. Assumes the sandbox checkout already has
# dependencies installed, the bridge extraction file transferred, and
# `pnpm build` has been run/recorded separately.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
cd "$ROOT" || exit 2
DB_NAME="${VALIDATION_DB:-phase3b3_liveval}"
EXTRACTION="${VALIDATION_EXTRACTION_FILE:-$ROOT/docs/benchmarks/v2/phase3b-validation/bridge-extraction.json}"
export VALIDATION_COMMIT="${VALIDATION_COMMIT:-$(git rev-parse HEAD 2>/dev/null || echo unknown)}"

bash scripts/v2-baseline/phase3b/handoff/db-setup.sh "$DB_NAME" || exit 1

PW="$(docker exec supabase_db_meta-virtual printenv POSTGRES_PASSWORD)"
export DATABASE_URL="postgresql://postgres:${PW}@127.0.0.1:54322/${DB_NAME}"
export SUPABASE_URL="http://127.0.0.1:54321"
export SUPABASE_ANON_KEY="x" SUPABASE_SERVICE_ROLE_KEY="x"

OUT_DIR="${VALIDATION_OUT_DIR:-docs/benchmarks/v2/phase3b-validation}"
mkdir -p "$OUT_DIR/screenshots"
node scripts/v2-baseline/phase3b/validation/preflight.mjs \
  --out "$OUT_DIR/preflight-result.json" \
  --shots "$OUT_DIR/screenshots" \
  --extraction-file "$EXTRACTION" \
  --server-port 3815 --web-port 5815
RC=$?
echo "== drop disposable DB $DB_NAME =="
docker exec supabase_db_meta-virtual psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q \
  -c "DROP DATABASE IF EXISTS $DB_NAME" || echo "WARN drop failed"
echo "PREFLIGHT_RC=$RC"
exit "$RC"
