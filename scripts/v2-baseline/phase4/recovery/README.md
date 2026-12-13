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

Run order in the sandbox:

```bash
bash scripts/v2-baseline/phase4/recovery/db-setup.sh phase4_recovery_db
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/phase4_recovery_db \
  pnpm --filter @office/server test        # affected DB checks on migrated schema
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/phase4_recovery_db \
  node scripts/v2-baseline/phase4/recovery/combined-workload.mjs \
    --port 2767 --clients 100 --commit 924f799 --out artifacts/combined.json
node scripts/v2-baseline/phase4/recovery/browser-transport.mjs \
    --port 2768 --commit 924f799 --out artifacts/browser-transport.json
bash scripts/v2-baseline/phase4/recovery/db-teardown.sh phase4_recovery_db
```

Honest labels: transcript submissions use the deterministic FixtureLlm
(no provider calls); caption/media traffic is simulated by those
submissions and is never counted as LiveKit. The combined run is a
short functional run on loopback in one sandbox (server + load share
4 vCPUs), not the 15-minute sustained/WAN capacity claim in
`ONE_OFFICE_100.md`.
