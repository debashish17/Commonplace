# Phase 4 — performance measurement harness and first runs (V2-4A.1)

**Work package / gate:** V2-4A.1 repeatable measurement harness (Phase 4, stopping for lead review; **V2-G4 not claimed** — that is 4A.3)
**Status:** passed as a task — repeated scenarios produced interpretable artifacts; GPU/WAN limits are explicit below, not filled with claims.
**Prerequisite:** owner approval to start Phase 4 on 2026-12-13 with formal V2-G3 signoff deferred (Phase 3 report `PHASE_3-MEETINGS.md`, lead review 2026-12-13: "Formal G3 remains open"). Measured commit `6e8e5f1b048b4dc266cec8ffe5bedbeeb30e0554` ("Prevent meeting prohibitions and questions from becoming decisions"). Reading path per `docs/v2/PHASE_4_PERFORMANCE.md`: START_HERE, V2-0A reports (0A.1–0A.3), ARCHITECTURE §12.1–12.2, DESIGN_SPEC §2/5/7/9, master plan Phase 4.
**Coder model:** Ember (this session). **Provider calls: 0. Spend: USD 0.** No product file, shared contract, planning doc, dependency, service or hosted setting was changed.

## Done

- **Harness** (`scripts/v2-baseline/phase4/`): `run-scenario.mjs` spawns a fresh isolated server per scenario from a *constructed* env (`env -i`: `AUTH_MODE=dev`, no `DATABASE_URL` → in-memory repo, no `LLM_API_KEY` → deterministic `FixtureLlm`; `/health` in every artifact proves `"llm":"fixture"`), joins real `@colyseus/sdk` clients in shards of ≤25 (`load-clients.mjs`: genuine `joinOrCreate("office", …)` with the product's JoinOptions, `move_intent` at the product's 20 Hz while moving), samples server CPU/RSS and sandbox loopback bytes from `/proc` every 250 ms, and merges pooled percentiles (`stats.mjs`, unit-tested 5/5). `ai-fixture.mjs` measures HTTP endpoint stages on the fixture stack; `browser-sample.mjs` measures the production preview build in headless Chromium via CDP (same pattern as `apps/web/scripts/screenshot.mjs`); `assets-inventory.mjs` inventories dist/public bytes. `run-all.sh` sequences everything on isolated interior ports (server 3467, web 5473).
- **Ran the full ladder twice** (10/25/50/100 × idle/moving × 2 repeats = 16 scenarios, 20 s windows), AI stages standalone and under 50 moving clients, browser samples (1 page 1440×810; 3 pages 640×360), and the asset inventory — all inside Docker Cloud sandbox `sbx_001m8gx71gkcpwdnhzr24mn3ezg` in a separate folder (`phase4-bench-6e8e5f1`, from `git archive 6e8e5f1`, only `.env.example` inside — no secrets copied), since removed. The pre-existing demo stack on the published 2567/5173 ports was health-checked before and after and left running untouched. Artifacts committed under `docs/benchmarks/v2/phase4/` (55 files: 16 merged scenarios, shard raws, 2 AI, 2 browser, 1 assets).

## Evidence

Host for all runs: sandbox VM `sbx-001m8gx71gkcpwdnhzr24mn3ezg`, Linux x86_64, 4 CPUs, 7964 MB RAM, Node v22.22.1, pnpm 12.8.1. Loopback-only networking (latency ≈0 by construction); server + client shards share these CPUs (per-process CPU reported). Repeats agree closely (ranges below span r1–r2).

### Connected clients (the product path, not sim loops)

Every scenario joined **100%** of its clients, with zero server `error` messages and zero leaves. Ack latency = send `seq` → a patch shows it as `lastSeq` (the tick/update delay a user feels). Loopback `rx` counts all locally delivered bytes (both directions; `rx≈tx` on loopback by construction — the rx figure is the wire volume, not rx+tx).

| Clients | Mode | Join p50 | Ack p50 / p95 / max | Patch-gap p95 | Patches/s/client | Server CPU (% of 1 core) | RSS peak | Loopback rx | rx/client |
|---|---|---|---|---|---|---|---|---|---|
| 10 | idle | 84–94 ms | — (nothing sent) | 51.6 ms | 12.8 | 2.6–2.8% | 142–146 MB | 17 KB/s | 1.7 KB/s |
| 10 | moving | 80–91 ms | 26–30 / 51 / 59 ms | 52.2–52.3 ms | 20 | 5.2–5.3% | 150–151 MB | 66–68 KB/s | 6.6–6.8 KB/s |
| 25 | idle | 109–115 ms | — | 51.7–51.8 ms | 14 | 2.9–3.3% | 147–151 MB | 46 KB/s | 1.9 KB/s |
| 25 | moving | 102–127 ms | 23 / 51–52 / 74 ms | 52.5–53.1 ms | 20 | 5.2–5.4% | 147–149 MB | 292–305 KB/s | 11.7–12.2 KB/s |
| 50 | idle | 165–196 ms | — | 51.8–52.0 ms | 16 | 2.8–2.9% | 147–148 MB | 111 KB/s | 2.2 KB/s |
| 50 | moving | 169–187 ms | 27–28 / 51 / 79 ms | 53.4 ms | 20 | 5.2–6.0% | 149–151 MB | 1045–1056 KB/s | 20.9–21.1 KB/s |
| 100 | idle | 296–348 ms | — | 52.3–52.5 ms | 19.9 | 5.5–5.7% | 153–156 MB | 290 KB/s | 2.9 KB/s |
| 100 | moving | 389–422 ms | 26–27 / 50–51 / 89 ms | 53.7–54.5 ms | 20 | 10.6–11.1% | 151–153 MB | 4079–4137 KB/s | 40.8–41.4 KB/s |

Read-out: at 100 *moving* clients the server uses ~11% of one core (~2.8% of all cores), RSS is flat (~150 MB at every level), and ack/patch latency does **not** degrade with load (p95 ≈ 51–54 ms at every level — the 50 ms tick quantum dominates). What scales hard is **bytes**: per-client loopback volume while moving grows 6.7 → 41 KB/s (≈330 kbit/s per user) from 10→100 clients, aggregate ×61 (≈4.1 MB/s at 100). Join latency also grows (p50 ≈0.4 s at 100, parallel shards of 25). CPU is sub-linear 10→50, then roughly doubles 50→100 in both modes (idle 2.9%→5.6%, moving 5.6%→10.9%) — the quadratic terms (per-tick `othersThan`/`keepApart` over all players, per-client patch encode of the whole player map) are emerging but not yet saturated on this hardware. No 100-user *capability* claim is made beyond these loopback conditions: this says nothing about WAN latency/loss, real browsers' decode cost, or rendering 100 avatars (see browser limits).

### AI fixture stages (0 provider calls)

Standalone server (`V2_ENABLED=1`, fixture LLM): `/health` p50 3 ms, `/me/day` 1 ms, project/account status 1 ms, legacy `/ask` sequential p50 2 ms (p95 3, max 21), 10-way concurrent `/ask` p50 10 ms, abstention `/ask` 1 ms, `/ask/v2` p50 2 ms, fixture meeting extraction (`acme-sync`) p50 3 ms with exactly 4 proposed changes ×5, idempotent replay 1 ms returning the same meeting, arbitrary-transcript fixture extraction 2 ms with 0 changes, pending-changes query 1 ms. Under 50 moving clients the same stages measure p50 1–2 ms (concurrent `/ask` p50 10 ms) — no measurable fixture-stage degradation at that load, consistent with the tick CPU headroom above. Two honesty notes: (1) `/ask/v2` on this phrasing abstained 15/15 (62 B responses; the empty in-memory memory store has no indexed statements) — its latency is the abstain path, not a full answer path; the legacy `/ask` responses were substantive (~1 KB). (2) The concurrent run executed against the standalone server *process* (see Deviations), same `V2_ENABLED=1` fixture config but with the standalone run's meetings already in its in-memory repo (pending-changes payloads doubled; latencies unchanged).

Historical live costs (cited, not re-measured; this run spent nothing): Spark held-out measurement (`final-measurement-results.json`, recomputed in `PHASE_2-G2-ASSESSMENT.md`) — 35 provider-exercised cases, 73 calls, 160,950 tokens, providerMs p50 13,021 / p95 30,107 / max 31,490. Cumulative Spark reservations are **at least USD18.50/20 authorised** after the restored-ledger correction (`PHASE_2-5b6533f-review.md`; actual billing unknown; the on-disk ledger still reads 145 attempts/USD14.50 — discrepancy retained, not edited here; paid runner remains disabled). Ember slices are token-labelled only per the owner free-week instruction: panel demo 5 calls, 5,980 input / 3,256 output tokens (`PHASE_2-EMBER-PANEL-DEMO.md`); retrieval repair 4 calls, 4,910 / 2,819 (`PHASE_2-EMBER-RETRIEVAL-REPAIR.md`); finish plan 5.6–8.8 s + answerV2 6.6–7.9 s per question (`PHASE_2-EMBER-FINISH.md`).

### Browser (software renderer — separate, not a GPU benchmark)

Headless Chromium (Playwright-cache `chrome-linux64/chrome`), SwiftShader Vulkan (`ANGLE … SwiftShader Device (Subzero)`), production preview build, sampler clicks the production "Join as Maya" gate (`AuthGate.tsx`) like a first-time user.

- **1 page, 1440×810:** `__officeReady` after 86.9 s; idle RAF p50 **3083 ms** (mean 0.38 FPS, n=6 in the window), walking p50 3217 ms; JS heap 61.8 MB; 119 resources, **11,262,147 B transferred** (12,783,163 B decoded) — largest: people `moves.glb` 1.51 MB, the three body GLBs ≈0.95–1.07 MB each, JS bundle 661,098 B encoded / 2,196,038 B decoded.
- **3 pages, 640×360:** all ready after 97–105 s; idle p50 3283 / 3500 / 3100 ms (0.36–0.38 FPS each). Three pages at 1440×810 never reached ready within 180 s (attempted; no artifact — recorded here instead of silently dropped). R3F draw-call info was **not** reachable from the page (`__r3f` absent on the canvas in the prod build), so draw calls remain unmeasured without product instrumentation. The 3-page run's `transferSize` entries sit at a 300 B floor (decoded sizes match the 1-page run); encoded/decoded sizes are the reliable figures there.

### Assets (static inventory)

`apps/web/dist` totals 54,744,466 B / 1170 files, of which Vite's copy of `public/` is 51,920,557 B: GLBs 262 files / 25,316,596 B (gzip 15,336,923 B), PNGs 901 files / 25,982,778 B (the catalogue/review imagery — shipped in the build but not fetched by the walking view: the browser transferred 119 resources), JS 2,795,049 B total across 2 files (main bundle gzip 659,515 B). First-load cost is the transferred 11.26 MB above, dominated by the four people GLBs (~4.5 MB, preloaded via `useGLTF.preload` in `Person.tsx`) and the furniture GLBs actually referenced.

## Largest measured actionable bottleneck → proposed 4A.2

**20 Hz full-map patch fan-out.** `OfficeRoom.poll()` broadcasts a patch of the *entire* player map to *every* client 20 times a second (`apps/server/src/room/office.room.ts:622-631`), regardless of distance or visibility. Measured consequence: per-client bandwidth while moving scales linearly with connected players (6.7 KB/s @10 → 41 KB/s @100, loopback-attributable share) and aggregate quadratically (~4.1 MB/s @100) — while tick CPU (11% of one core @100 moving), ack latency (flat p95 ≈51 ms) and RSS (flat ~150 MB) show the server itself is not yet compute-bound. On any real network, per-user downstream and server egress bind before tick CPU does. The secondary, emerging term is the per-tick O(N²) `othersThan` list-building + `keepApart` scans (`office.room.ts:643-676,669-676`, `npcs.ts:112-121`, `packages/shared/src/sim/apart.ts:43-64`): CPU doubles 50→100 in both modes, so it will bind next; it is the smaller, safer first fix if the lead prefers it.

**Proposed 4A.2 (one bottleneck, lead to confirm which):**
- *Primary (bandwidth fan-out):* thin remote-player updates in `apps/server/src/room/office.room.ts` (`poll()`/`broadcastPatch()` strategy — e.g. near players at full rate, far players at a reduced rate or on-change), touching `apps/server/src/room/schema.ts` only if a reduced remote view proves necessary; `packages/shared/src/net/index.ts` constants **only** via a lead-approved shared-contract request; verify `apps/web/src/net/connection.ts` + `interp.ts` tolerate the thinner remote cadence (ArrivalPacer/interpolation were designed for uneven delivery, `ARCHITECTURE.md` §12.1). Authority, collision (`keepApart`) and prediction semantics must not change.
- *Alternative (CPU term):* hoist `othersThan` construction out of the per-player loop in `office.room.ts:643-660` (and the per-NPC rebuild in `npcs.ts:114-121`), with any `keepApart` signature change in `packages/shared/src/sim/{index,apart}.ts` again lead-owned.
- *Regression checks (same-scenario before/after, either choice):* `BENCH_LEVELS="100" BENCH_REPEATS="1" BENCH_DURATION_S=20 bash scripts/v2-baseline/phase4/run-all.sh` ladder sections — pass signals: joined 100/100, ack p95 ≤ ~55 ms, patch-gap p95 for near players unchanged, loopback rx/client at 100 moving materially below the 41 KB/s baseline (primary) or server CPU at 100 moving materially below 10.6–11.1% (alternative), RSS not worse; plus `apps/server/src/room/{office.room,npcs,inputs,fixedStep}.test.ts`, `packages/shared/src/sim/apart.test.ts`, `packages/shared/src/net/net.test.ts`, web interp tests, `e2e/demo.spec.ts` (two-browser presence/approval), and a screenshot visual compare. Asset-transfer and browser-frame claims stay out of 4A.2 unless separately assigned.

## Deviations / limitations (all disclosed, none hidden)

- **Runner log-line bug:** `run-scenario.mjs` threw on its final console line (`merged.results.server.rss`) *after* writing each artifact, so every scenario logged `exit=2` despite complete artifacts. Verified locally: all 16 merged artifacts parse, show `llm:"fixture"` and full joins. Fixed in the committed harness after the run; measurements unaffected (the throw is after the write).
- **`run-all.sh` process bug:** bare `wait` also waited on the background AI-concurrent server, and `stop_server` killed the launcher subshell instead of the exec'd node child — so the concurrent AI phase ran against the standalone server process (EADDRINUSE in its log; same fixture config, accumulated in-memory state; see AI notes). The stuck sequence was killed by PID (bench processes only; demo verified healthy), the browser/assets tail was completed by recovery scripts on the same sandbox/ports, and both bugs are fixed in the committed `run-all.sh` (`wait` on shard PIDs only; `exec` in `start_server`). The committed `run-all.sh` therefore differs from the exact bytes that ran the ladder in those two spots only.
- **Browser harness fixes during the run:** Chromium binary discovery needed the `chrome-linux64` layout; the production "Join as Maya" gate had to be clicked before the office mounts. Both fixes are in the committed `browser-sample.mjs`.
- **3-page 1440×810 browser attempt failed** (no ready in 180 s) and is reported as a failed attempt; the 640×360 artifact replaces it with its viewport labelled.
- Loopback only; no WAN, reconnect-window or degraded-network behaviour (that is 4A.3). Database/Postgres and live-provider latency/cost are not measured here (in-memory + fixture by construction). Rendering at 10/25/50/100 *browsers* was not attempted — 100 SwiftShader renderers would measure the sandbox, not the product; the connected-client ladder is the scaling evidence, the browser samples are single-client software-renderer evidence. A smoke scenario (10 moving, 8 s) validated the harness before the ladder and is not among the committed artifacts.
- Sandbox bench folder, tarballs and logs were deleted after artifact download; final probes: bench ports 3467/5473 free/refused, demo `:2567/health` OK (`llm:"meta"`, its own pre-existing stack), demo web `:5173` HTTP 200 — the demo was never disrupted. One orphaned *bench* vite preview (from the recovery scripts' subshell) was found still holding 5473 after cleanup and killed by its specific PID; demo vite (pid from before this task) untouched.

## Files changed (all within 4A.1 ownership)

- `scripts/v2-baseline/phase4/`: `README.md`, `stats.mjs`, `stats.test.mjs`, `load-clients.mjs`, `run-scenario.mjs`, `ai-fixture.mjs`, `browser-sample.mjs`, `assets-inventory.mjs`, `run-all.sh` (new).
- `docs/benchmarks/v2/phase4/`: 55 result artifacts (16 merged scenarios + shard raws, `ai-fixture-standalone.json`, `ai-fixture-concurrent50.json`, `browser-1page.json`, `browser-3pages-640.json`, `assets.json`) (new).
- `docs/reports/v2/PHASE_4-PERFORMANCE.md`: this report (new).

**Files changed outside "Owns":** none. No planning docs edited.

**Checks:** `node --check` clean on all `.mjs`; `node --test stats.test.mjs` 5/5 (locally and in the cloud run); cloud `pnpm install --frozen-lockfile` exit 0; server+web builds OK; ladder/AI/browser/assets artifacts as above (scenario exit codes stamped 2 by the log-line bug — see Deviations; artifacts verified complete). No product test suites were run (no product code changed); the pre-existing local demo was left running and healthy throughout.

## Requests

- Lead decision for 4A.2: primary bandwidth fan-out vs alternative `othersThan` hoist (exact files above). If the primary is chosen and needs `packages/shared/src/net` constants or a schema change, that is a shared-contract request for lead approval before edits.
- Whether draw-call/frame profiling on a real GPU (named laptop hardware) should be scheduled separately — SwiftShader numbers here cannot answer it.

## How to verify

```bash
# artifacts
ls docs/benchmarks/v2/phase4/
node -e "const fs=require('fs');for(const f of fs.readdirSync('docs/benchmarks/v2/phase4').filter(f=>f.startsWith('clients')&&!f.includes('shard'))){const j=JSON.parse(fs.readFileSync('docs/benchmarks/v2/phase4/'+f,'utf8'));console.log(j.label,j.joined,'/',j.clientsRequested,j.server.health.llm)}"
# harness unit check + smoke-scale rerun (isolated ports, no secrets needed)
node --test scripts/v2-baseline/phase4/stats.test.mjs
pnpm install --frozen-lockfile
BENCH_LEVELS="10" BENCH_REPEATS="1" BENCH_DURATION_S=8 BENCH_COMMIT=6e8e5f1b048b4dc266cec8ffe5bedbeeb30e0554 \
  bash scripts/v2-baseline/phase4/run-all.sh
```

**Next:** stop for lead review. 4A.2 not started; no optimisation implemented under 4A.1.
