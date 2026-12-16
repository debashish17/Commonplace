#!/usr/bin/env bash
# Rerun selected server suites against the disposable DB with the
# password assembled in-process (never printed). Sandbox only.
set -u
cd "$(cd "$(dirname "$0")" && pwd)/../../../.." || exit 2
PW="$(docker exec supabase_db_meta-virtual printenv POSTGRES_PASSWORD)"
export DATABASE_URL="postgresql://postgres:${PW}@127.0.0.1:54322/${1:-phase3b3_handoff}"
export SUPABASE_URL="http://127.0.0.1:54321"
export SUPABASE_ANON_KEY="x" SUPABASE_SERVICE_ROLE_KEY="x"
shift || true
pnpm --filter @office/server exec vitest run "$@"
