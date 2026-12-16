# Phase 4A.2 — batch player updates for a populated office (V2-4A.2 batch-updates)

Work package / gate: Phase 4A.2 batch-updates (`docs/v2/PHASE_4_BATCH_UPDATES.md`), stopping for lead review within Phase 4; **V2-G4 not claimed**
Status: passed as an optimisation task. Deterministic work reduction is unit-proven; the matched browser run caught up after dispersal (prior run's sole fail), while crowded frame times on this renderer did not improve (see Evidence).
Parent package: V2-4A. Prerequisite commit: `ffb268c` (assignment + populated-browser review). Code commit: `d895f12743958da28ea156e60e0e14edfbad1b49`.

## Done

All heavy work ran in Docker Cloud sandbox `sbx_001m8gx71gkcpwdnhzr24mn3ezg` only, from isolated `git archive` checkouts, on isolated ports (e2e 5190/2590, browser 3467/5473/9641). The shared demo (5173/2567, `llm:"meta"`) was health-checked before and after every phase and left running untouched; bench ports verified free after each phase. No local test/build/browser work (local file edits and JSON parsing only); 0 provider/paid calls; no server, shared-contract, dependency, asset, camera, movement or demo-setting changes; prior evidence and the populated-browser harness unchanged in the repo.

**Product change** (`apps/web/src/net/connection.ts` only): a `PlayerUpdateBatch` per attached room now queues the raw decoder objects from the `players`/`npcs` `onAdd`/`onChange`/`onRemove` callbacks (last write per id wins) and publishes them once when the room fires `onStateChange` after a decoded patch; a microtask fallback flushes changes queued outside a patch (players already present when callbacks register, whose `onAdd` fires immediately). Consequences, by construction:

- One `useNet.setState` publication per patch instead of one per changed player; one players-record (resp. npcs-record) spread copy per changed slice per patch instead of one per change; unchanged slices are not replaced and unchanged player views keep their object identity in the new record.
- Nested-only patches still work: `look`/`activity` callbacks queue the same raw player (the batch converts the live decoder object once at flush, safe because every field of a patch is applied before any callback fires and the flush lands before the next patch can decode). A player monitored by parent+look+activity callbacks in one patch is converted once, not three times.
- `latestSelf` stays synchronous: the local player's view is converted and stored in the callback itself, before the batch closes, and the published store entry is that same object. No patch is dropped: the flush boundary is per decoded patch, so remote snapshots reach interpolation once per patch exactly as the room sent them.
- Stale work cannot publish: `stopNet`, socket drop, and room replacement all cancel the batch (generation + cancelled flag); a queued microtask from a dead batch no-ops, and callbacks from a replaced room are ignored.

## Evidence

Sandbox: Linux x86_64, 4 vCPU (AMD EPYC), 7,964 MB RAM, Node v22.22.1. Browser numbers are headless Chromium **SwiftShader software rendering** at 1440×810 — not a GPU benchmark (same conditions as the baseline run).

Focused tests (new `apps/web/src/net/connection.test.ts`, 8 tests, driven through `startNet` against a fake Colyseus room that replays decoder-style patches): burst of 100 player changes in one patch produces exactly 1 store notification (0 before the batch closes), prior record/views unmutated, untouched player's view reference stable, empty patch publishes nothing; `latestSelf` updates synchronously on parent and nested-look callbacks before publication and is reference-identical to the published entry; remove→re-add, add→remove and change→remove orderings within a batch end in the final state; NPC-only batches leave the players record identical; pre-existing players publish via the microtask fallback; queued changes are dropped on socket drop, after `stopNet` teardown, and from a replaced room.

| Check (all in sandbox, exit codes as shown) | Result |
|---|---|
| `pnpm --filter @office/web exec vitest run src/net/connection.test.ts src/net/pageLifecycle.test.ts src/net/invites.test.ts src/net/interp.test.ts` | 26 passed (8 new + 18 existing), exit 0 |
| `pnpm --filter @office/web typecheck` | exit 0 |
| `pnpm --filter @office/web lint` | exit 0 (full web package, `--max-warnings 0`) |
| `pnpm --filter @office/web test` (full web suite) | 300 passed / 4 skipped (pre-existing http-contract skips), 48 files passed / 1 skipped, exit 0 |
| `pnpm test:e2e -- e2e/multiplayer.spec.ts` | 1 passed (2.4 m), exit 0; log in `docs/benchmarks/v2/phase4-batch-updates/e2e/multiplayer.log` |
| `pnpm test:e2e -- e2e/demo.spec.ts` | 1 passed (4.5 m), exit 0; exact demo preserved; log in `…/e2e/demo.log` |

**Populated browser, single matched run** of the unchanged harness (`run.sh`, production build, 99 real SDK clients, 25 s windows, identical settings/ports) from a clean archive of `d895f12`, output to `docs/benchmarks/v2/phase4-batch-updates/populated-browser.json` (+ `populated-run.log`, `shots/`). Verdict **13 pass / 0 fail / 3 observed, 427 s total**, against the prior baseline's **12 pass / 1 fail / 3 observed, 940 s**.

| Scenario | This run (`d895f12`) | Prior baseline (`b1f5176`) |
|---|---|---|
| Baseline frame p50 (n=8) | 3216.6 ms, 324 calls / 2.81 M tris per frame | 3216.6 ms, 327 calls / 2.82 M — unchanged |
| Crowded frame p50 (n=4) | 7566 ms (min 7466 / max 7816), 852 calls / 7.15 M tris per frame | 6900 ms, 831 calls / 7.01 M — same within small-n variance |
| Crowded counts | DOM in-viewport 99→93→87 through the window; settle converged (series 2), but pill-rect match 96/99 vs prior 99/99 (pb-96/97/98 share one actual pill centre; counts unaffected) | 99→80→86; match 99/99 |
| Dispersed convergence | **PASS in 52.1 s** (7 polls; DOM 80→…→23 vs geometric 14 while draining) | **FAIL after 265.8 s** (DOM 77 vs geometric 14) |
| Dispersed moving window | DOM in-viewport 15→18→21 vs geometric pill-centre 18→20 — browser tracks server truth; frame p50 4166 ms (n=6), 447 calls / 3.82 M tris per frame (true dispersed rendering; matches the prior smoke's dispersed-first numbers) | DOM 73–76 vs geometric 14–20 (lagged crowded rendering); frame p50 6816 ms, 793 calls / 6.70 M tris — lag-contaminated |
| Window wall times | crowded window step 83 s, dispersed placement 64 s, dispersed window step 53 s | 209 s, 278 s, 218 s |
| Input latency (observed) | baseline 2467 ms, crowded 108 ms, dispersed 4467 ms; stop ≈151 ms throughout | 2926 ms, 110 ms, 4220 ms — frame-cadence variance, no single-number claim |
| CPU (% of one core) | server 1.3 / 10.1 / 9.1 (baseline/crowded/dispersed) | 1.1 / 9.1 / 8.6 — server still not the constraint |

The browser **truly caught up** this run: after dispersal the DOM counts drained to the geometric counts inside the settle bound, and the dispersed moving window rendered the dispersed floor (`shots/dispersed.png` shows the scattered floor, where the baseline run's screenshot showed the lagged crowd). 99/99 SDK joins, 0 leaves, 0 browser exceptions in both runs; page load identical (119 resources, 11.26 MB transferred).

**Measured work reduction vs end-user effect, kept separate:**

- *Proven by construction/unit counts:* for a patch changing C players, store publications C→1, record spreads C→1 per slice, subscriber-notification rounds C→1 (each of the ~103 per-remote subscriptions now wakes once per patch instead of once per changed player), and nested-callback conversions 3→1 per player. This is the O(N²)→O(N) removal the populated-browser report identified.
- *Observed end-user effect on this renderer:* dispersal convergence flipped from fail (266 s) to pass (52 s) and evaluate-blocked phases drained ~3× faster; but crowded frame p50, draw calls and triangles are unchanged within variance, and input latency remains frame-bound. Batching removed main-thread patch-processing work that starved convergence under CPU saturation; it does not reduce rasterisation/render-submission cost, which dominates crowded frames here. Single run this side and last, same sandbox/machine/settings; other sandbox load is unrecorded, frame n is 4–8, and SwiftShader numbers must not be extrapolated to GPU hardware.

## Next measured bottleneck (if pursued)

Crowded **render submission**: 99 visible people add ≈527 draw calls and ≈4.34 M triangles per frame over baseline (≈5.3 calls and ≈44 k tris per visible person, skinned clones), framing at ~7.6 s/frame on SwiftShader. Per the crowded review, a named-GPU-hardware sample must precede any `Person.tsx` render-cost decision. Secondarily, one publication per patch still wakes every per-remote subscription once per patch and re-renders the `Players` list whenever the players record changes (`Players.tsx` fan-out was out of this task's ownership).

## Deviations / limitations (all disclosed)

- The first harness invocation aborted before any measurement on CRLF line endings in the archived `run.sh` (the known sandbox quirk prior Phase 4 tasks stripped sandbox-only); after a sandbox-only `sed` strip in the isolated checkout — repo harness byte-identical — the single measurement run above completed. No benchmark tuning, settings changes or retries of the measurement itself.
- One run per side; crowded frame intervals rest on n=4 samples in both runs; crowded settle pill-rect match was 96/99 this run vs 99/99 prior (counts/convergence unaffected, three pills share an actual centre).
- Loopback only; no WAN, media/LiveKit, Postgres or provider measurement in this task. Heap samples differ in completeness between runs (prior crowded `before` was null on an evaluate timeout; this run measured 137.5→142.0 MB crowded, 131.4→136.8 MB dispersed) and are not claimed as an effect.

## Files changed (owned paths only)

- `apps/web/src/net/connection.ts` (modified), `apps/web/src/net/connection.test.ts` (new) — commit `d895f12`.
- `docs/benchmarks/v2/phase4-batch-updates/`: `populated-browser.json`, `populated-run.log`, `shots/{baseline,crowded-settled,crowded,dispersed}.png`, `e2e/{multiplayer,demo}.log` (new).
- `docs/reports/v2/PHASE_4-BATCH-UPDATES.md`: this report (new).

**Files changed outside "Owns":** none. Prior populated-browser evidence and harness untouched.

## Requests

- None blocking. Optional follow-ups for the lead to assign separately: GPU-hardware crowded sample before any render-cost work; `Players.tsx` single fan-out subscription if per-patch subscriber wake-ups are profiled next.

## How to verify

```bash
# in the Docker Cloud sandbox, from a clean archive of d895f12:
pnpm install --frozen-lockfile
pnpm --filter @office/web exec vitest run src/net/connection.test.ts
pnpm --filter @office/web typecheck && pnpm --filter @office/web lint && pnpm --filter @office/web test
pnpm test:e2e -- e2e/multiplayer.spec.ts
pnpm test:e2e -- e2e/demo.spec.ts
BENCH_COMMIT=d895f12743958da28ea156e60e0e14edfbad1b49 \
OUT=docs/benchmarks/v2/phase4-batch-updates/populated-browser.json \
  bash scripts/v2-baseline/phase4/populated-browser/run.sh   # strip CRLF in the sandbox copy first on Windows archives
# artifacts (local parse only):
node -e "const j=require('./docs/benchmarks/v2/phase4-batch-updates/populated-browser.json');console.log(j.verdict)"
```

**Next:** stop here for lead review within Phase 4. No further optimisation started; V2-G4 remains open.
