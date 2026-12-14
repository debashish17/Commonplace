# Phase 4A.3 recovery probes

Verification-only tools for `docs/v2/PHASE_4_RECOVERY.md` (commit 924f799).
No product files are changed by these probes; everything runs against the
built server on isolated ports in the Docker Cloud sandbox.

| File | Purpose |
|---|---|
| `server-env.mjs` | Shared helpers: constructed-env server spawn (fixture LLM, dev auth), SDK/postgres resolution, HTTP, /proc sampling. |
| `db-setup.sh` / `db-teardown.sh` | Create/drop the guarded disposable DB `phase4_recovery_*` in the sandbox-local Supabase instance; apply `auth-stub.sql`, ALL migrations, `seed-isolated.sql`. Demo DB untouched. |
| `combined-workload.mjs` | One Postgres-backed office, 100 SDK clients (20 moving, 5 meeting zones), concurrent transcript submissions + duplicate-key submissions, contested/stale approvals, indexing/Ask/isolation checks, then separate degradation (simulated send-pause), disconnect/resume, expired-reconnect and server-restart phases. |
| `browser-transport.mjs` | Two real Chromium contexts running the installed `@colyseus/sdk` against the new server: reflected-schema/float32 decode, movement acks, drop/resume, expired reconnect, restart rejoin. No 3D scene (transport only). |

Run order for the workload probes in the sandbox. The disposable database
uses stub Auth tables. Run the full server suite separately as described below.

```bash
bash scripts/v2-baseline/phase4/recovery/db-setup.sh phase4_recovery_db
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/phase4_recovery_db \
  node scripts/v2-baseline/phase4/recovery/combined-workload.mjs \
    --port 2767 --clients 100 --commit 924f799 --out artifacts/combined.json
node scripts/v2-baseline/phase4/recovery/browser-transport.mjs \
    --port 2768 --commit 924f799 --out artifacts/browser-transport.json
bash scripts/v2-baseline/phase4/recovery/db-teardown.sh phase4_recovery_db
```

## Full server suite with real local Auth

The seed and JWT tests create users through Supabase Auth. Pointing only
DATABASE_URL at a disposable database leaves Auth writing to the demo
database. The profile foreign key then fails. Use a fresh disposable
archive checkout without environment files, with the workspace dependencies
installed. The commands below edit only that checkout's config. Run them
in a dedicated Bash shell with ports 55320–55329 free and a new project ID.

```bash
set -euo pipefail
project="cp-check-$(date +%s)"
sed -i "s/^project_id = .*/project_id = \"$project\"/; s/5432\([0-9]\)/5532\1/g; s/8083/8183/g" supabase/config.toml
grep -Fxq "project_id = \"$project\"" <(tr -d '\r' < supabase/config.toml)
pnpm exec supabase start -x studio,imgproxy,inbucket,storage-api,realtime,postgrest,postgres-meta,edge-runtime,logflare,vector,supavisor >/dev/null
trap 'pnpm exec supabase stop --project-id "$project" --no-backup' EXIT
unset API_URL DB_URL ANON_KEY SERVICE_ROLE_KEY
set -a
source <(pnpm exec supabase status -o env | grep -E '^(API_URL|DB_URL|ANON_KEY|SERVICE_ROLE_KEY)=')
set +a
[[ "$DB_URL" == *"@127.0.0.1:55322/"* && "$API_URL" == http://127.0.0.1:55321 ]]
export DATABASE_URL="$DB_URL" SUPABASE_URL="$API_URL"
export SUPABASE_ANON_KEY="$ANON_KEY" SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY"
pnpm db:seed
pnpm --filter @office/server test
```

Honest labels: transcript submissions use the deterministic FixtureLlm
(no provider calls); caption/media traffic is simulated by those
submissions and is never counted as LiveKit. The combined run is a
short functional run on loopback in one sandbox (server + load share
4 vCPUs), not the 15-minute sustained/WAN capacity claim in
`ONE_OFFICE_100.md`.
