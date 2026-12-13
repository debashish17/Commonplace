# Phase 4A.3 — Populated browser: one Chromium page, 100 people (V2-4A.3 populated-browser)

Work package / gate: Phase 4A.3 populated-browser measurement (`docs/v2/PHASE_4_POPULATED_BROWSER.md`), stopping for lead review within Phase 4; **V2-G4 not claimed**
Status: passed as a measurement task (12 pass / 1 retained fail / 3 observed in the artifact); the single fail is a measured result (dispersed render lag), not a harness failure. Limitations are labelled inline.
Parent package: V2-4A. Measured commit: `b1f51767318520d9aaa4ccca9c1a157056a357e8` (product code unchanged by this task).

## Done

All heavy work ran in Docker Cloud sandbox `sbx_001m8gx71gkcpwdnhzr24mn3ezg` only, from an isolated `git archive b1f5176` checkout plus this task's harness directory (the only scoped patch), on isolated ports (server 3467, web preview 5473, Chrome debug 9641). The shared demo (5173/2567, in-memory `llm:"meta"`) was health-checked before and after and left running untouched; bench ports verified free after cleanup. No local server/build/browser/load work (local `node --check` and JSON parsing only); 0 provider/paid calls, no media connections, no product/shared/dependency changes, no visual-design changes.

**Harness** (`scripts/v2-baseline/phase4/populated-browser/`): one warmed production-built page (vite build with `VITE_SERVER_URL` at the bench server, `vite preview`, ordinary assets/camera/animation/quality — no `?noao`/`?noshadow`, no zoom changes) joined as Maya, `__officeReady` waited on once, then 99 real `@colyseus/sdk` clients (`pb-0..98`, product `DEFAULT_LOOK`, real 20 Hz `move_intent`) added around it. Scenarios in executed order: (1) one-person baseline, (2) crowded — 99 placed by dev-only `teleport_admin` (fallback rounds, verified per client against its own server position) in the walking camera's screen-basis grid around the clamped view target at spawn, static-settle verified, then moving window, (3) dispersed — 99 across the whole floor, static settle attempted, then moving window. Crowded runs before dispersed for a measured reason (browser lag, below).

Player and rendered-avatar counts are verified **separately**: server `players.size`/positions from SDK state; mounted remotes from `[data-testid="remote-name"]` DOM pills split by pill text (bench `pb-<idx>` vs preset-name NPCs — `Players.tsx` uses the same testid for both, a smoke-run finding); in-viewport from pill bounding rects; plus a Node geometric projection of observer-seen server positions through the walking-camera model (zoom 62) and, at crowded settle, per-person pill-rect vs predicted-centre matching. Draw calls/triangles come from a harness-injected WebGL prototype counter (CDP `addScriptToEvaluateOnNewDocument`; no product instrumentation; includes shadow + postprocessing passes). Input responsiveness = CDP ArrowUp keydown → observer SDK patch showing Maya moved >0.1 m or speed >0.05 (100 ms poll).

## Evidence

Host/renderer (every number below): sandbox VM `sbx-001m8gx71gkcpwdnhzr24mn3ezg`, Linux x86_64, 4 vCPU (AMD EPYC), 7,964 MB RAM, Node v22.22.1; headless Chromium, **SwiftShader software rendering** (`ANGLE … SwiftShader Device (Subzero)`, WebGL2) at 1440×810 — **not** a GPU benchmark anywhere below. Load: `__officeReady` after 79.7 s (single attempt, 240 s bound); 119 resources, 11,262,106 B transferred / 12,790,035 B decoded (largest: people `moves.glb` 1.51 MB). Server: constructed env, `/health` proves `llm:"fixture"`, in-memory repo. SDK: 99/99 joined (p50 66 ms, p95 136 ms, max 193 ms), `players.size` max 100 observed, 0 leaves, 0 unexpected SDK errors (`unwalkable` ×117 = expected teleport placement probes), 848,021 `move_intent`s sent. Browser: 0 console errors, 0 exceptions, 1 log error (a 404 resource; text retained in artifact).

| Scenario | Server players (SDK) | Mounted bench avatars (DOM) | In-viewport bench (DOM / geometric) | Frame p50 (n) | Draw calls/frame | Triangles/frame |
|---|---|---|---|---|---|---|
| Baseline (1 person) | 1 (+probe-verified separately) | 0 bench, 4 NPC mounted | 0 / — (0 NPC in view) | 3217 ms (n=8), fps 0.305 | 327 | 2.82M |
| Crowded static settle | 100 | 99 | **99 / 99** (pill-rect match 99/99 ≤60 px) | — | — | — |
| Crowded moving (25 s RAF) | 100 | 99 | 99→80→86 / 81→56 | 6900 ms (n=4), fps 0.141 | 831 (+505) | 7.01M (+4.19M) |
| Dispersed (server truth) | 100 | 99 | DOM 73–76 lagged / **14–20** | see lag note | see lag note | see lag note |

- **Baseline:** frame p50 3217 ms / p95 3467 / mean 3279 (n=8), 327 calls/frame, 2.82M tris/frame, JS heap 71.4→63.5 MB, input latency 2926 ms (stop 151 ms), server CPU 1.1% of one core. Input latency here is frame-cadence bound (one frame ≈3.2 s).
- **Crowded:** placement verified 99/99 in both phases. At static settle the browser had fully converged to server positions (convergence series 98→99 vs geometric 99; per-person pill rects matched camera-model predictions for 99/99 within 60 px; `crowded-settled.png` shows the standing grid). Moving window (25 s RAF-clock; 138 s wall because DOM/screenshot/input evaluates wait behind slow frames while clients keep moving — drift during waits is captured by the geometric snapshots): frame p50 6900 ms (n=4, min 6850 / max 7350; 2.15× baseline p50), 831 calls/frame of which `drawElements` ≈548/frame vs baseline ≈44 (**+504 ≈ 5.1 draws per visible person**), 7.01M tris/frame (**+4.19M ≈ 42k tris per visible person**), heap 213.8 MB after (before-value null — evaluate timed out, recorded as null), input latency 110 ms this run (see variance note). Screenshot `crowded.png` shows the dense moving crowd mid-window.
- **Dispersed:** placement verified 99/99 against server positions; geometric in-frame count 14 at settle (20→14 across the window) — that is the server-truth dispersed visibility. **The browser did not converge to it:** after the crowded moving phase, a bounded 240 s static-settle poll never converged (DOM in-viewport 85→73…78 vs geometric 14 across 8 polls; retained fail). During the dispersed moving window DOM stayed 73–76 in-viewport while geometry said 14–20, so its frame p50 6816 ms (n=4) and 793 calls / 6.70M tris per frame describe **lagged crowded rendering, not dispersed rendering** — labelled as such wherever cited. `dispersed.png` likewise shows the lagged crowd, not the dispersed floor. Input latency 4220 ms. Supporting dispersed-first evidence exists in the committed smoke (`smoke.json`, 8 s windows, dispersed measured before any moving crowd): DOM≈geometric (~15 in view), frame p50 ≈4.1 s, ≈430–455 calls/frame — i.e. dispersed rendering itself is much cheaper; that is smoke-labelled supporting evidence, not a real-run claim.
- **Input latency variance (honest range):** baseline 2926 ms (smokes 2425–2926 ms, frame-bound); crowded 110 ms (real) vs 7667 ms (smoke5); dispersed 4220 ms (real, lag-contaminated) vs 110 ms (smoke5). Latency depends on frame phase and backlog state at dispatch; no single-number claim is made from these.
- **CPU:** server 1.1% (baseline) → 9.1% (crowded) → 8.6% (dispersed) of one core — the server is not the constraint. Harness (99 in-process SDK clients) ~20%; loadavg 4.5–4.7 on 4 cores (saturated; SwiftShader raster is in Chrome child processes, so main-pid CPU ~0.1–0.3% understates the browser tree — labelled in the artifact).

## Largest measured constraint → concrete recommendation

**Browser-side cost of 100 visible moving people, on two distinct axes:**

1. **Render submission (measured):** going from 1 to 99 visible persons adds ≈505 draw calls and ≈4.19M triangles per frame (≈5.1 `drawElements` and ≈42k tris per person, `apps/web/src/office/Person.tsx` skinned clones via `apps/web/src/net/Players.tsx`) and, on this software rasterizer, frame p50 rises 3.2 s → 6.9 s. The baseline scene alone is already 2.82M tris/frame. Whether a real GPU sustains this is **unverified** — SwiftShader numbers must not justify asset/render changes by themselves.
2. **Patch-processing lag (measured):** after a 100-player moving phase, rendered positions lag server truth for minutes (smoke3: no convergence in 180 s idle; real run: no convergence in 240 s, DOM draining only ≈85→73). Code inspection identifies the amplifier: `apps/web/src/net/connection.ts:265-303` converts every changed player/npc in its own `onChange` and spread-copies the whole players record per change (`{ ...s.players, [id]: next }`), so a tick with ~100 movers costs O(N²) record copying plus a full store notification to 103 per-remote subscriptions in `Players.tsx`. Under sandbox CPU saturation (rasterizer sharing cores) the queue grows faster than it drains; on GPU hardware the rasterizer would not compete for main-thread cores, so magnitude there is also unverified — but the O(N²) shape is product code either way.

**Proposed next optimisation (separate assignment, not started):** coalesce net-store updates to once per patch in `apps/web/src/net/connection.ts` (accumulate changed player/npc views during a patch's callbacks, flush one `setState` per tick/microtask, preserving `latestSelf` semantics), optionally replacing the 103 per-remote subscriptions in `apps/web/src/net/Players.tsx` with one fan-out subscription. Regression: net/connection + interp unit tests, multiplayer e2e (`e2e/demo.spec.ts`, `e2e/multiplayer.spec.ts` presence), and a same-harness before/after rerun expecting dispersed convergence inside the settle bound and collapsed input-latency variance. A GPU-hardware re-measure should precede any `Person.tsx` render-cost work.

## Deviations / limitations (all disclosed)

- **Order:** crowded measured before dispersed (smoke-proven lag); the real-run dispersed window is therefore lag-contaminated and labelled above — its server-side placement/visibility (geometric 14) is verified, its rendered visibility is not (DOM lagged). No second real run was attempted within the bounded-retry budget.
- **Smoke iterations (8 s windows, committed: `smoke.json`, `smoke3.json`, `smoke5.json`):** smoke1 (dispersed-first v1: NPC pills share the bench testid — counts fixed by pill-text split; placement `unwalkable` errors initially miscounted as faults — now tallied by code); smoke2 (static position snapshots added; crowded static DOM 14 vs geometric 99 first isolated the lag); smoke3 (180 s non-convergence series — kept as lag evidence); smoke4 (crowded-first converged 99/99, then a harness `pillRectMatch` NameError — fixed); smoke5 (crowded-first full pass at 8 s; dispersed settle poll starved — replaced by the bounded convergence poll used in the real run). Smoke2/smoke4 artifacts are described here but not committed.
- **Window wall time:** requested 25 s RAF windows took 138–153 s wall in the populated scenarios because DOM/screenshot/input evaluates block behind slow frames while SDK clients keep moving; geometric snapshots before/after bound the drift (crowded geometric 81→56). Frame n is small (4) at these frame times — distributions are reported with n, not smoothed.
- The harness retains a legacy-order fallback block (unused in the real run: crowded-first executed). Chrome CPU is main-pid only. Heap `before` for crowded and `after` for dispersed are null (evaluate timeouts, caught and recorded). Loopback only; no WAN, media/LiveKit, Postgres, or provider measurement in this task. Sandbox bench folder removed after download; demo re-verified healthy (`llm:"meta"` untouched), bench ports free.

## Files changed (owned paths only)

- `scripts/v2-baseline/phase4/populated-browser/`: `populated-browser.mjs`, `run.sh`, `README.md` (new).
- `docs/benchmarks/v2/phase4-populated-browser/`: `populated-browser.json` (real run), `smoke.json`/`smoke3.json`/`smoke5.json` (labelled smokes), `shots/{baseline,crowded-settled,crowded,dispersed}.png` (new).
- `docs/reports/v2/PHASE_4-POPULATED-BROWSER.md`: this report (new).

**Files changed outside "Owns":** none. No product code changed, so no product test suites were run; checks were `node --check` on the harness (local + sandbox, exit 0), frozen install + server/web production builds in the sandbox (exit 0), and the sandbox real run via `run.sh` (harness exit 3 = the one retained dispersed-convergence fail; artifact complete).

## Requests

- Lead decision: assign the `connection.ts` per-patch coalescing optimisation (exact files and regression list above) as the next 4A.2-style task, with this harness as its before/after measurement.
- Schedule a named-GPU-hardware browser sample before any `Person.tsx` render-cost decision; SwiftShader cannot answer it.

## How to verify

```bash
# in the Docker Cloud sandbox, from a clean archive of b1f5176 plus the harness dir:
BENCH_COMMIT=b1f51767318520d9aaa4ccca9c1a157056a357e8 \
  bash scripts/v2-baseline/phase4/populated-browser/run.sh
# artifacts (local parse only):
node -e "const j=require('./docs/benchmarks/v2/phase4-populated-browser/populated-browser.json');console.log(j.verdict, j.scenarios.crowded.frameMs, j.scenarios.crowded.glCountersWindow.perFrame)"
```

**Next:** stop here for lead review within Phase 4. No optimisation implemented, no Phase 5 started.
