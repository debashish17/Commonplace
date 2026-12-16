# Phase 4A.3 populated-browser harness

Measures the **actual production-built office** in **one** headless Chromium
page with **99 other real `@colyseus/sdk` clients** in the same room:

1. **Baseline** — the browser page alone (one person, plus server NPCs).
2. **Crowded** — 99 SDK clients placed in the browser camera's visible area
   (walking-view screen-basis grid around the clamped view target at spawn),
   moving at the product's 20 Hz `move_intent` rate. Measured before
   dispersed: smoke runs showed the page's patch-processing backlog grows
   during a 100-player moving phase under sandbox CPU saturation, after
   which rendered positions lag server truth for minutes (see "Browser lag"
   below).
3. **Dispersed** — the same 99 placed across the whole floor, moving.

One warmed page for all three (`__officeReady` waited on once). Ordinary
assets, camera, animation and quality settings are preserved: production
`vite build` + `vite preview`, no `?noao`/`?noshadow`, no zoom changes.

## Counts are verified separately (never socket count alone)

- **Server players**: `state.players.size` observed by the SDK clients, and
  each client's own session presence.
- **Mounted remote avatars**: `[data-testid="remote-name"]` pills in the page
  DOM (one per mounted remote `Person` in `Players.tsx`).
- **In-viewport avatars**: those pills whose bounding rect intersects the
  1440×810 viewport, sampled before/mid/after each window.
- **NPCs** are counted separately (`office-name colleague` pills minus the
  remote-name pills) and from server `state.npcs.size`.
- **Draw calls / triangles**: harness-injected WebGL prototype counters
  (CDP `addScriptToEvaluateOnNewDocument`, no product instrumentation),
  taken over the same RAF window. Includes shadow + postprocessing passes;
  the baseline delta is the added-persons share.

Placement uses the dev-only `teleport_admin` message and is verified per
client against its own server position (fallback-offset rounds; failures
recorded, never silently counted as placed).

## Run (Docker Cloud sandbox only)

```bash
# in the sandbox, from a clean archive checkout of the measured commit plus
# this harness directory:
BENCH_COMMIT=<sha> bash scripts/v2-baseline/phase4/populated-browser/run.sh
# smoke (shorter windows, same 99 clients):
POPULATED_WINDOW_S=8 BENCH_COMMIT=<sha> bash scripts/v2-baseline/phase4/populated-browser/run.sh
```

Isolated ports: server 3467, web preview 5473, Chrome debug 9641 (override
via `SERVER_PORT`/`WEB_PORT`/`DEBUG_PORT`). The harness spawns its own
server (constructed env: dev auth, in-memory repo, `FixtureLlm`) and vite
preview and cleans them up; demo ports 2567/5173 are only health-probed.

Retries are bounded by design for slow software rendering: one ready
attempt (240 s), one screenshot attempt per scenario (90 s), sampler
timeout window+150 s. First failures are retained in the artifact.

## Browser lag (measured, not assumed away)

At 100 players moving, the browser applies a 20 Hz patch in which every
player changes; `connection.ts` converts each changed player and copies the
whole players record per change, and every remote subscribes to the store.
Under the sandbox's saturated CPUs (SwiftShader raster shares cores with
the page main thread) that processing can fall behind realtime: smoke runs
showed rendered positions still reflecting the dispersed moving phase
minutes into a later static settle (DOM in-viewport ≈15 while
server-geometry predicted 99). The harness therefore measures crowded
first, polls a bounded convergence at the static settle (DOM vs geometric
counts plus per-person pill-rect predictions), and records
DOM-vs-geometric divergence in every moving window. On a real GPU the
rasterizer does not compete for main-thread cores, so the magnitude there
is unverified — the per-patch O(N²) store-copy cost in `connection.ts` is
the product-side amplifier to profile next if the lead wants it.

## Honest limits

- Headless Chromium in the sandbox renders with **SwiftShader (software)**:
  frame times measure that renderer on that VM, not laptop/phone GPU
  capacity. Software vs GPU is labelled in the artifact and the report.
- Server, 99 SDK clients, Chromium and the load harness share the sandbox's
  4 vCPUs; per-process CPU is recorded so contention is visible.
- Loopback only; no WAN, no media/LiveKit, no paid/provider calls.
- SDK clients all use the product `DEFAULT_LOOK` (earlier phase4 harnesses'
  convention); per-person clone/mixer cost is the same either way, body
  geometry/textures are cached by the client as in a real session.
