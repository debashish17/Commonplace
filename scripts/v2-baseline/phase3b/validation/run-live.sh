#!/usr/bin/env bash
# V2-3B live validation runner (SANDBOX ONLY — the guarded hosted attempt).
# Creates disposable DB phase3b3_livevalrun, assembles DATABASE_URL
# in-process (never printed), runs live-run.mjs (one attempt), drops the
# disposable DB. The allowance env must be exported by the launcher:
#   COMMONPLACE_HOSTED_ALLOWANCE_MINUTES_PER_PARTICIPANT=<cumulative cap>
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
cd "$ROOT" || exit 2
DB_NAME="${VALIDATION_DB:-phase3b3_livevalrun}"
export VALIDATION_COMMIT="${VALIDATION_COMMIT:-$(git rev-parse HEAD 2>/dev/null || echo unknown)}"
if [ -z "${COMMONPLACE_HOSTED_ALLOWANCE_MINUTES_PER_PARTICIPANT:-}" ]; then
  echo "refusing: COMMONPLACE_HOSTED_ALLOWANCE_MINUTES_PER_PARTICIPANT unset"
  exit 2
fi
bash scripts/v2-baseline/phase3b/handoff/db-setup.sh "$DB_NAME" || exit 1
PW="$(docker exec supabase_db_meta-virtual printenv POSTGRES_PASSWORD)"
export DATABASE_URL="postgresql://postgres:${PW}@127.0.0.1:54322/${DB_NAME}"
export SUPABASE_URL="http://127.0.0.1:54321"
export SUPABASE_ANON_KEY="x" SUPABASE_SERVICE_ROLE_KEY="x"
# The local signer holds the persistent one-use reservation for this run
# and reconciles it in place to actual minutes; the sandbox harness must
# not also record usage (that would double-count).
export VALIDATION_SKIP_USAGE_RECORD=1
OUT_DIR="${VALIDATION_OUT_DIR:-docs/benchmarks/v2/phase3b-validation}"
mkdir -p "$OUT_DIR/live-screenshots"
node scripts/v2-baseline/phase3b/validation/live-run.mjs \
  --clips "$HOME/workspace/liveval-clips" \
  --out "$OUT_DIR/live-result.json" \
  --shots "$OUT_DIR/live-screenshots" \
  --server-port 3816 --web-port 5816
RC=$?
echo "== drop disposable DB $DB_NAME =="
docker exec supabase_db_meta-virtual psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q \
  -c "DROP DATABASE IF EXISTS $DB_NAME" || echo "WARN drop failed"
echo "LIVE_RC=$RC"
exit "$RC"
