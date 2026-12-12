# V2-4A.2 — measured bandwidth reduction for the 100-person office

**Work package / gate:** V2-4A.2 single lead-assigned bandwidth optimisation (Phase 4; stopping for lead review; **V2-G4 not claimed** — that is 4A.3)
**Status:** passed as a task — one exact-value reduction retained (−9.1% patch bytes/user at 100 moving clients, same workloads, no correctness regression found); three larger measured costs documented as lead decisions, not implemented.
**Parent package:** V2-4A. **Prerequisite commit:** `afeef8e` (lead acceptance of 81abd39) on `codex/v2-0a-baseline`. Reading path per `docs/v2/PHASE_4_BANDWIDTH.md`: AGENTS.md, START_HERE.md, PHASE_4_PERFORMANCE.md + prerequisites (ARCHITECTURE §12.1–12.2, DESIGN_SPEC §2/5/7/9, master Phase 4, V2-0A reports skimmed), ONE_OFFICE_100.md, both Phase 4 reports including the final lead correction in `PHASE_4-4A1-review.md`.
**Execution:** all heavy work in Docker Cloud sandbox `sbx_001m8gx71gkcpwdnhzr24mn3ezg` (`sbx --cloud exec`), separate directory `~/workspace/phase4bw` (from `git archive afeef8e`, only `.env.example` — no secrets copied), bench server port 3481, e2e ports 5190/2590. The pre-existing demo on 2567/5173 was health-checked before/after every phase and left running untouched. **Provider calls: 0.**

## Done

- **Transport instrumentation** (`scripts/v2-baseline/phase4/transport-count.mjs`, new; wired into `load-clients.mjs`/`run-scenario.mjs`): a counting WebSocket subclass installed before the SDK loads attributes every received frame by Colyseus protocol category (JOIN_ROOM handshake, initial state, patches incl. empty, `zone_event`, other room messages by type name, error/ping/other) and phase (joinWarmup / steady / post), splitting protocol overhead (code byte + TIMED/UNRELIABLE prefix, ROOM_DATA type encoding, JOIN_ROOM token/serializer/reflection framing) from payload. Payloads are never decoded or retained. Zone events are counted by a registered handler (no SDK console spam) and cross-checked against transport frames. Sent bytes counted by protocol code. Each scenario artifact gains a `transport` block with per-connected-user steady rates and a loopback cross-check against **TX only**.
- **Baseline attribution (product @ afeef8e):** 50 and 100 moving clients ×2 trials (20 s steady), idle controls at 50/100, joins separated via the joinWarmup phase. Plus an offline per-field encode experiment (real `Encoder` + `stepPlayer`/`keepApart`/`NpcDirector` replication, 100 movers × 400 ticks; output in `docs/benchmarks/v2/phase4-bandwidth/field-attribution-baseline.txt`).
- **One retained reduction:** `apps/server/src/room/schema.ts` declares the `float32` wire type for `x`, `z`, `facing`, `speed` (players + NPCs) and look `height`, replacing `number`. The installed encoder's number codec already sent every such value as float32 (0 float64 cases in 74,937 float changes; its 1e-4 gate always passes at office magnitudes) but added a marker byte per changed field; `float32` writes the same 4 value bytes without it. Decoded values are bit-identical to today; `lastSeq` stays `number` (adaptive integer, 1–3 B, already narrower).
- **After runs:** identical workloads (50/100 moving ×2, idle controls), same comparisons (below). No other product file changed (`office.room.ts` untouched — see Decisions).

## Evidence

Host: sandbox VM, Linux x86_64, 4 CPUs, 7964 MB RAM, Node v22.22.1, pnpm 12.8.1, loopback networking (as 4A.1). Bench server constructed env (`AUTH_MODE=dev`, in-memory, `llm:"fixture"` in every artifact). 20 Hz input/movement kept; demo on port 2567 health `llm:"meta"` before/after, untouched.

### Steady-window received bytes per connected user (WebSocket payload, measured at client transports)

| Clients × mode | Trial | Patch B/s/user (base → after) | Zone B/s/user | Total received B/s/user (base → after) | Ack p95 base → after | Server CPU %1core base → after |
|---|---|---|---|---|---|---|
| 100 moving | r1 | 33,833 → 30,871 | 1,411 → 1,492 | 35,243 → 32,363 | 54 → 54 ms | 10.37 → 10.14 |
| 100 moving | r2 | 34,308 → 31,073 | 1,459 → 1,330 | 35,767 → 32,403 | 53 → 53 ms | 9.88 → 9.32 |
| 50 moving | r1 | 15,672 → 13,919 | 863 → 861 | 16,535 → 14,780 | 50 → 51 ms | 5.64 → 5.80 |
| 50 moving | r2 | 15,424 → 13,806 | 798 → 795 | 16,222 → 14,601 | 51 → 49 ms | 5.04 → 5.24 |
| 100 idle | r1 | 798 → 688 | 0 | 798 → 688 | — | 4.74 → 5.24 |
| 50 idle | r1 | 512 → 441 | 0 | 512 → 441 | — | 3.48 → 3.18 |

Means (moving): **patch bytes/user −9.1% at 100** (34,070 → 30,972 B/s/user; patch payload 1,691/1,714 → 1,541/1,553 B per patch) and **−10.8% at 50** (15,548 → 13,863). Total received −8.8% / −10.3%. Patch-gap p95 unchanged (100: 58.0/58.3 → 57.7/57.2 ms; 50: ~55 ms both). RSS peak unchanged (~150 MB). Zero error codes, zero leaves, zero unacked inputs, `playersSeenMax` = full count in every run, before and after. Sent bytes/user unchanged (~715 B/s move_intent payload at 20 Hz). Loopback TX cross-check: client WebSocket (rx+tx) sits at 0.889 of loopback TX at 100 moving before, 0.879/0.884 after (residual = TCP/IP + WebSocket framing + ACKs + other netns traffic; TX only, never RX+TX).

Category split at 100 moving (steady, r1 baseline): patch 67,665,200 B / 40,000 frames (20/s/user, payload 67,625,200, overhead 40,000 = 1 B protocol byte each, 0 empty), zone_event 2,821,400 B / 44,700 frames (~4% of received), everything else 0. Join control: JOIN_ROOM + initial-state ≈ 10.9 KB per joined client at 100 (state size grows with room population; float32 saves ~5 B/player inside it, within join-order variance). Idle steady traffic is patch-only (NPC movement + ticks with changes; identical mechanism).

### Where the patch bytes go (offline encode attribution, 100 movers, baseline schema)

Per-patch payload 1,837.8 B (experiment; real runs measured 1,691–1,714 B/patch — shares transfer, levels differ slightly). Trajectory-neutral freeze variants (x/z change counts identical in every variant, confirming neutrality):

| Field | Changes/patch | Freeze-variant saving | Share |
|---|---|---|---|
| x + z | 125.2 | genuine movement (not freezeable without precision/cadence trade) | ~41% of field cost |
| `lastSeq` | 100 (every mover, every tick) | **460.5 B/patch** | **25.1%** |
| `speed` | 32.9 | 192.6 B/patch | 10.5% |
| `facing` | 31.0 | 183.8 B/patch | 10.0% |
| pose / zoneId | 4.0 / 0.9 | — | ~1.8% |
| ref-switch/map overhead (residual) | — | — | 15.2% |

Float paths: 74,937 float32-marker changes, **0 float64**, 686 integer-valued float changes in 400 ticks. Predicted float32 saving ≈187 B/patch; measured in the same experiment after the schema change: 1,654.7 B/patch (**−183.1 B, −10.0%**), and in real runs −150…−161 B/patch payload. A float32-snapped `speed`/`facing` assignment guard (in `office.room.ts`) was also measured: −8.7 B/patch (0.5%) — sub-float32 jitter is negligible, so it was **not** implemented.

## Decisions (measured, deliberately not implemented — need lead/contract decisions)

1. **`lastSeq` is replicated to everyone but only the owner reconciles against it** (25.1% of patch payload, ~460 B/patch at 100 movers, ≈9.2 KB/s/user). Owner-only replication needs either StateView filters (`@colyseus/schema` v5 supports per-client views; every client would then encode its own view each patch — CPU cost at 100×20 Hz must be prototyped before retaining) or migrating the ack to the new TIMED/`defineInput` channel (a net-contract change). Either changes what remote clients see in `PlayerView.lastSeq`. **Smallest decision needed:** lead approves a shared/wire contract task naming the mechanism; then prototype with the CPU guardrail (server CPU at 100 moving currently ~10% of one core — retain only if it stays modest, say ≤15%).
2. **Quantizing `facing` (uint16 wrap) / `speed` (uint16)** would save ~5% + ~5% of patch payload, but snaps stored values — a precision trade the brief forbids without approval.
3. **`zone_event` fan-out** is 4.0% of received steady bytes at 100 moving (broadcast to all per crossing; the web handler currently validates and discards — "no UI consumes it yet", `connection.ts`). Narrowing recipients or coalescing needs a consumer/contract decision; disabling was explicitly out of scope.
4. `office.room.ts` assignment guards: measured negligible (above) — no change retained there.

## Checks (all in Docker Cloud unless noted)

- `node --test stats.test.mjs transport-count.test.mjs` — **11/11 pass** (6 new transport tests: patch/timed/unreliable/empty, initial state, JOIN_ROOM split, zone/other data, msgpack readers, phase buckets + merge).
- Server room suite `vitest run src/room/{schema,office.room,inputs,fixedStep,npcs}.test.ts` — **59/59 pass** (incl. new float32 wire-type pin in `schema.test.ts`, reconnect/session-replacement tests, zone_event test). This suite drives real SDK clients over sockets against the float32 schema.
- Web prediction + interpolation `src/net/{predict,interp}.test.ts` — **25/25 pass**.
- Full suites in cloud: shared **173/173**, web **251 pass / 4 skipped** (contract opt-in), server **544 pass / 13 skipped / 22 failed** — all 22 failures are Postgres tests failing on the sandbox demo database's older schema (`column "client_request_id" of relation "meetings" does not exist`, `column "evidence" of relation "proposed_changes" does not exist`) in db/http/indexing/ask files untouched by this task; not float32-caused (quoted errors are missing DB columns). DB state predates current migrations; no DB was reset or migrated by this task.
- Typecheck `--filter @office/server --filter @office/web --filter @office/shared run typecheck` — **pass**. Lint: `eslint` on `schema.ts`, `schema.test.ts`, `transport-count.mjs`, `transport-count.test.mjs` — **clean**. The two modified harness files (`load-clients.mjs`, `run-scenario.mjs`) retain 27 pre-existing Node-global `no-undef` errors under the root config (process/console/setInterval, predating this task — the same count as before this task's edits minus the four in the new files, which are clean; package lint scopes `eslint src` and is unaffected).
- Multiplayer browser: `e2e/multiplayer.spec.ts` attempted **twice** in cloud — both times timed out at the second page's 300 s `__officeReady` bound (17–21 min runs; the spec's own comments record 222 s second-page ready on 4-vCPU SwiftShader historically, and this sandbox also hosts the idle demo stack). Not an assertion failure and no decode errors were reported. Single-page browser proof (throwaway cloud spec, log in `phase4-bandwidth/e2e/bw-debug.log`): page reached `online`, self snapshot decoded with exact float32 values (`z=37.400001525878906`, `height=1.6799999475479126`), 1 passed in 2.1 min after slow join retries (seat-reservation expiries under load). Node SDK clients additionally decoded the float32 schema at 100 clients in every after-run (playersSeenMax=100, acks flowing, zero errors). Reconnect correctness: covered by the room suite above (dropped-session replacement, two tabs) — the bench ladder itself does not drop clients.
- Demo preservation: `curl 127.0.0.1:2567/health` → `{"ok":true,...,"llm":"meta","calls":"off"}` and web :5173 HTTP 200 before, between, and after all phases; bench/e2e processes cleaned up by PID/port checks (ports 3481/5190/2590 free at end).

## Deviations / limitations

- Loopback only (no WAN/GPU/browser-render claims), server + client shards share the sandbox CPUs (per-process CPU reported), demo stack resident in the same sandbox (idle; adds schedule contention, hence the e2e multiplayer timeouts above). 20 s steady windows, as 4A.1 — no sustained-capacity claim.
- The per-field attribution experiment is an offline replication (real Encoder + shared sim + NPC director, bench-identical inputs); its script was a cloud throwaway and is **not committed** — both variants' full outputs are committed as `field-attribution-baseline.txt` / `field-attribution-float32.txt` and the method is described above. Real-run patch levels (1,691 B/patch) run ~8% below the experiment (1,838 B); the retained saving was re-measured on the real ladder (−9.1%), which is the claim.
- The two multiplayer e2e attempts are recorded as failures-of-schedule above; recommended lead-side rerun on the owner's box (where the spec historically passes) if a two-browser pass is required for acceptance. Test timeouts were not changed (not owned).
- Server full-suite Postgres failures are a pre-existing sandbox DB/migration mismatch (see Checks); they also mean those 22 tests did not exercise current code against Postgres here. No database was reset, migrated or touched outside those test fixtures' own writes on the sandbox-local DB.

## Files changed

- `apps/server/src/room/schema.ts` — float32 wire types for x/z/facing/speed/height (comment explains the marker-byte saving and why `lastSeq` stays `number`). `apps/server/src/room/office.room.ts` — **unchanged** (evaluated, no justified change).
- `apps/server/src/room/schema.test.ts` — float32 wire-type pin.
- `scripts/v2-baseline/phase4/transport-count.mjs` (new), `transport-count.test.mjs` (new), `load-clients.mjs`, `run-scenario.mjs`, `README.md` — transport attribution + merge + docs.
- `docs/benchmarks/v2/phase4-bandwidth/` (new): `baseline/` + `after/` (6 merged scenarios + shard raws each), `field-attribution-*.txt` (2), `e2e/*.log` (3: two multiplayer attempts + single-page debug). Original 4A.1 artifacts untouched.
- `docs/reports/v2/PHASE_4-BANDWIDTH.md` — this report (new).

**Files changed outside "Owns":** none. No shared contract, wire message, client, dependency or infrastructure change; schema field names and JS types unchanged (reflection-driven decode tested in Node + browser).

## Requests

- Lead decision on `lastSeq` owner-only replication (Decision 1 above) — largest remaining exact saving (~25% of patch payload); needs a contract task + CPU prototype before any code.
- Whether quantizing `facing`/`speed` is acceptable precision policy (Decision 2), and who should receive `zone_event` (Decision 3).
- Rerun `e2e/multiplayer.spec.ts` on the owner's box if a two-browser pass is required for acceptance; in this sandbox it is schedule-bound at the second page's ready wait (two recorded attempts).

## How to verify

```bash
# artifacts (means recomputed from the committed JSONs)
ls docs/benchmarks/v2/phase4-bandwidth/baseline docs/benchmarks/v2/phase4-bandwidth/after
node --test scripts/v2-baseline/phase4/transport-count.test.mjs   # 6/6 (any Node ≥18; no deps)
# full rerun: in Docker Cloud only — git archive <commit> into a separate dir, pnpm install,
# pnpm --filter @office/server build, then per scenario:
#   node scripts/v2-baseline/phase4/run-scenario.mjs --clients 100 --mode moving --duration-s 20 \
#     --label <label> --port 3481 --commit <sha> --out <file>.json
# room suite: pnpm --filter @office/server exec vitest run src/room/schema.test.ts src/room/office.room.test.ts
```

**Open questions:** the three decisions under Requests. **Next:** stop for lead review at this commit. V2-4A.3 / V2-G4 not started; no further optimisation implemented under 4A.2.
