# Phase 4A.3 sustained office harness

Verification-only tools for `docs/v2/PHASE_4_SUSTAINED_OFFICE.md`. No product
files are changed. Everything runs in the Docker Cloud sandbox
`sbx_001m8gx71gkcpwdnhzr24mn3ezg` on isolated ports with a disposable
migrated Postgres database; the shared demo (ports 5173/2567, demo DB) is
never touched.

| File | Purpose |
|---|---|
| `sustained-office.mjs` | 100 real SDK clients (60 outside, 20 continuous movers; four groups of ten in `meeting_a`/`acme_room`/`project_room`/`meeting_b` with movement bursts and continuous interim captions) against the built server + isolated Postgres. Five concurrent save waves at 8/28/48/68/88% of the steady window: each group fetches its real server-issued live session key via `POST /calls/token`, sends final synthetic captions over the real transport, then posts duplicate ends concurrently with a partial client transcript (the saved record must hold the server-buffered finals). Marker waves (unique per group+wave) prove separation/evidence/retrieval; the fixture wave sends the exact Acme lines for four proposals and record-links per meeting. 5 s bucket sampling of achieved concurrency, ack and patch-gap percentiles, transport bytes, server/harness CPU and RSS, errors and load average; indexing latency per wave; Ask-under-load probes; post-window DB/saved-source/retrieval verification. |

Honest labels (repeated in every artifact): no LiveKit/media connections
(dummy credentials only make token issuance carry the real session
metadata), no provider/paid calls (FixtureLlm), synthetic captions,
dev `teleport_admin` placement with zone membership polled from server
state, save poster split from token-fetching leader (see the header
comment in `sustained-office.mjs` for why, and the fully-aligned warmup
smoke), loopback-only network, and a co-resident load generator in the
single mandated sandbox VM (harness CPU is reported per bucket so
contention stays visible). Artifacts contain aggregate metrics only:
no transcript text, marker literals, tokens, session keys, or
credentials (session keys appear only as sha256 fingerprint prefixes).

## Run order (inside the sandbox, isolated checkout of the measured commit)

```bash
# 1. Isolated migrated DB (guarded name; reuses the 4A.3 recovery tooling):
bash scripts/v2-baseline/phase4/recovery/db-setup.sh phase4_recovery_sustained

# 2. Frozen install + server build (once per checkout):
pnpm install --frozen-lockfile
pnpm --filter @office/server build

# 3. Sustained run (defaults: 90 s warmup + 900 s steady):
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/phase4_recovery_sustained \
  node scripts/v2-baseline/phase4/sustained/sustained-office.mjs \
    --port 2967 --commit <measured-sha> \
    --warmup-ms 90000 --steady-ms 900000 \
    --out docs/benchmarks/v2/phase4-sustained/sustained.json

# 4. Teardown of ONLY the disposable DB:
bash scripts/v2-baseline/phase4/recovery/db-teardown.sh phase4_recovery_sustained
```

Smoke (harness iteration only, not sustained evidence): same command with
`--warmup-ms 20000 --steady-ms 60000` and a `-smoke` output name.

Exit codes: 0 = no failed checks, 3 = finished with failed checks
(artifact still written, first failures preserved), 2 = fatal (artifact
with `fatal` + phase is still written when possible).
