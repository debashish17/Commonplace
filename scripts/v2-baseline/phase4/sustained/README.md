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

## Consolidation run (16 December, on `d8affc3`)

Same harness, updated for the current product paths; artifacts under
`docs/benchmarks/v2/phase4-sustained/consolidation-d8affc3/` (prior
artifacts preserved). Changes vs the original sustained run:

- **Scoped finals only in waves:** `caption_send` carries
  sessionId+segmentId+trackId+clientSeq (unscoped finals are never
  stored in callable zones), with product-style identical resend until
  a stored/duplicate ack; sender sequences restart per session.
  Interim continuous captions stay unscoped (broadcast-only).
- **Participant confirmations:** every group member sends
  `call_admit {zoneId, sessionId, endConfirm:true}` per wave (gated on
  admission rows visible in Postgres), and replies to
  `call_end_request` with `call_end_confirm` ready only after its
  finals are acked. Wave checks assert the product invariant (all
  snapshot replies ready, none unresolved); snapshot sizes recorded.
- **Disposable-DB personas:** HTTP auth resolves only DEMO_PEOPLE names
  to profile UUIDs; memberships.user_id is TEXT, so
  `seed-consol.sql` (applied by `run-consol.sh` after `db-setup.sh`)
  adds membership rows for the synthetic token fetchers' legacy dev
  ids. Harness/DB-only; no product change.
- **Per-marker Ask attribution** checks (first/last marker waves):
  booleans only, no marker literals in artifacts. Measured boundary:
  marker meetings outside `project_room` have no entity link (no
  proposals → no record-link; bookings create none), and marker-token
  questions do not retrieve their own meeting (top-4 ranking) — both
  preserved as failures, not worked around.

Run order (sandbox): `setup-consol.sh` (extract overlay → LF fix →
frozen install → server build) → smoke via `run-consol.sh
phase4_recovery_pre301 <out> 20000 60000` → main via `launch-main.sh`
(detached; DB `phase4_recovery_main301`, 90 s + 900 s) → pack via
`pack-consol.sh` → `cleanup-consol.sh`. `run-consol.sh` drops its
disposable DB after the run. Preflight iterations are preserved as
`smoke-attempt{1,2,3}.json` (401 personas, admission race/seq gap, then
pass) beside the final `smoke.json`.
