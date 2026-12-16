# Phase 4A.3 — degraded network (delayed transport) check

Work package / gate: Phase 4A.3 degraded-network (`docs/v2/PHASE_4_DEGRADED_NETWORK.md`), parent V2-4A; stopping for lead review. **V2-G4 not claimed.**
Status: passed for the assigned targeted check (21 pass / 0 fail / 4 observed in the real run); limitations below are scope labels, and G4 acceptance remains the lead's decision.
Prerequisite / measured commit: `c51287d` (server health in both sessions reported this exact version string; no product files changed).

## Done

- Built an isolated loopback TCP relay (`relay.mjs`): raw byte-stream proxy (matchmaking HTTP + WebSocket pass through unparsed, clients unmodified), per-direction per-connection bounded delay (75 ms base + seeded uniform 0–50 ms jitter) with a monotonic release clamp preserving byte order under jitter, queue bound that pauses the source and drains before resuming (backpressure), and flush-before-FIN half-close propagation. No loss/reordering/duplication/bandwidth cap is added — those impairments are explicitly not modelled.
- Ran two matched sessions against the built server + real `@colyseus/sdk` transport, 100 joined clients each: **normal** (all direct) and **delayed** (same indices, 13 impaired via the relay: movers 0–9, `meeting_a` sender 80, receivers 82/`meeting_a` and 92/`meeting_b`; the other 87 unmodified direct clients are in-session controls, cohort-B movers 10–19 direct in both sessions). 20 s movement windows at the product 20 Hz, synthetic interim caption probes in both rooms during the window, then stop-and-converge.
- All work ran in Docker Cloud sandbox `sbx_001m8gx71gkcpwdnhzr24mn3ezg` only, from an isolated `git archive` checkout of `c51287d` plus the new `degraded-network/` harness, on isolated loopback ports 3067 (server) / 3068 (relay). Frozen install + server build executed there; the first relay smoke exposed a harness bug (below) that was fixed in the relay with a regression test before the measured runs. The shared demo (5173/2567) was health-checked before/after only (`llm:"meta", calls:"off"` both times, unchanged) and never touched; machine network settings untouched; own server/relay processes confirmed stopped and the sandbox checkout/temp files removed afterwards (other pre-existing checkouts preserved). No local server/build/test/load work (local file edits and JSON parsing only), no paid/provider calls (FixtureLlm), no LiveKit/media, no new dependencies, no sensitive data in artifacts (probe ids/hashes only — leak-checked locally: no caption text, tokens, `live:` keys or JWTs).

## Evidence

Real run artifact: `docs/benchmarks/v2/phase4-degraded-network/degraded-network.json` (+ `.log`), verdict **21 pass / 0 fail / 4 observed, exit 0, 59.5 s**. Smoke (iteration only, 6 s windows, post-fix relay): `smoke.json` + `smoke.log`, same verdict shape, exit 0.

| Measure | Normal (direct) | Delayed session |
|---|---:|---:|
| Joined | 100/100 (join p50 43 ms) | 100/100; impaired join p50 468 ms, direct p50 42 ms |
| Movement ack cohort A (n≈3986) | p50 27 / p95 56 / p99 59 / max 62 ms | p50 **257** / p95 300 / p99 303 / max 348 ms (impaired route) |
| Movement ack cohort B control (n≈3980) | p50 30 / p95 56 / p99 59 ms | p50 34 / p95 54 / p99 59 ms (direct; stable vs normal) |
| Unacked in flight at window end | 0 (all movers) | 0 (all movers) |
| Errors / unexpected disconnects | 0 / 0 | 0 / 0 |
| Convergence after final stop intent | 20/20 own+observer ack, 20/20 position-stable | 20/20 own+observer ack, 20/20 stable; impaired observer-ack p50 200 ms, direct 100 ms (100 ms poll granularity) |
| Caption delivery | 6/6 probes to all 10 zone members | 6/6 probes to all 10 zone members; isolation breaches 0 both sessions |
| Caption delay by path (delayed session) | direct→direct p50 0–1 ms (normal session) | impaired→direct p50 116 ms (n=24); direct→impaired p50 96 ms (n=3); impaired→impaired p50 215 ms (n=6, incl. sender self-receipt); direct→direct in-room p50 1 ms (n=27) |
| Relay added delay | — | config 75+0–50 ms/direction; measured chunk delay p50 100 ms up / 102 ms down, p95 123 ms; raw health RTT added median **200 ms** (direct median 2 ms; nominal added 150–250 ms) |

## Harness bug found and fixed in smoke (not a product issue)

The first 6 s smoke passed its checks but the relay RTT probe measured ≈101 ms added — one-way, not two-way. Cause: the relay tore connections down on peer `close`, discarding bytes still queued for delayed delivery and propagating FIN early, and Node sockets without `allowHalfOpen` auto-end their writable side on peer FIN. Fixed by flushing each direction's queue before propagating FIN and opening both relay sockets with `allowHalfOpen:true`; added a half-close regression test. Relay tests after the fix: **3/3 pass** (order+delay bounds, half-close delivery, burst backpressure with intact hash). The retained `smoke.json` is the second (post-fix) smoke; the first smoke's anomaly is recorded here rather than as a retained artifact. During the measured runs the 1 MiB/direction queue bound never paused a source (small movement/caption frames; pauses = 0) — the bound mechanism itself is proven by the burst unit test, not by the session load.

## Honest labels / limitations

- **Delayed transport ≠ sender pause** (the 4A.3 send-pause simulated a sender locally; nothing is paused here) **≠ packet loss/reordering** (loopback TCP is loss-free/ordered; not modelled) **≠ reconnect** (SDK reconnection disabled in the harness so leaves are counted; no reconnect exercised — reconnect-under-delay remains untested here) **≠ real WAN** (single 4-vCPU sandbox; server, relay, load generator and the idle shared demo co-resident; no Internet path, bandwidth limit or separate load machine).
- Short targeted check only: 20 s movement windows inside ~60 s sessions. **No sustained-capacity, browser-rendering, live-media or production claim.** Captions are synthetic interim inputs (`final:false`); final-segment buffering/meeting saves are not exercised.
- Server ran the in-memory repo + FixtureLlm (no `DATABASE_URL`/provider keys; movement and caption broadcast are room-local paths, as in the 4A.1 ladder) — no DB persistence, indexing or Ask path is measured here. Placement used labelled dev `teleport_admin`; zone membership polled from server state.
- Convergence/ack timing resolution: ack latencies are per-message; convergence detection polls every 100 ms, so convergence p50s are multiples of 100 ms (a harness measurement limit, noted in the artifact, not a product property).
- Focused checks only per the V2 task workflow (relay `node --test`, smoke, real run in the sandbox). Full `pnpm typecheck/lint/test` were not run for this measurement-only task at package-closure scope; no product files changed.

## Actionable product issues

None observed. Under 150–250 ms added RTT for the impaired cohort at 100 total clients: no errors, no unexpected disconnects, no unacked movement inputs at window end, clean convergence to authoritative state after motion stops, and caption isolation held across both rooms with delivery delays tracking the relay directions on each path. (Expected physics, not a defect: an impaired mover's authoritative position necessarily lags its inputs by the upstream delay while the server applies held keys; the final zero intent still converges cleanly.)

Files changed outside "Owns": none. Changed (owned paths only): `scripts/v2-baseline/phase4/degraded-network/{relay.mjs,relay.test.mjs,degraded-network.mjs,README.md}`, `docs/benchmarks/v2/phase4-degraded-network/{degraded-network.json,degraded-network.log,smoke.json,smoke.log}`, this report. Pre-existing untracked local files left untouched and uncommitted.

Requests: none (no contract/dependency/product changes needed).

How to verify: `scripts/v2-baseline/phase4/degraded-network/README.md` run order (archive checkout → frozen install/build → `node --test …/relay.test.mjs` → harness run) in sandbox `sbx_001m8gx71gkcpwdnhzr24mn3ezg`; artifacts `sessions.normal/delayed.movement`, `sessions.*.convergence`, `sessions.*.captions.byPathDelaysMs`, `sessions.delayed.relayStats`/`relayRttProbe`, `checks` in `degraded-network.json`; run log `degraded-network.log`.

Open questions: none for this task. Whether reconnect-under-delay, loss/reordering, a real WAN path, or browser rendering under delay should be measured (and where) is a lead/G4 scoping decision — none are claimed here.

Next: unblocked for lead review of the degraded-network check and the Phase 4A.3/G4 decision. Not started.
