# Phase 4 benchmark harness (V2-4A.1)

Repeatable measurements for Phase 4 performance work. Everything here runs
against the *real product paths*: real `@colyseus/sdk` clients joining the
`office` room and sending `move_intent` at the product's 20 Hz tick rate,
real HTTP endpoints, and a real Chromium page. Nothing loops the shared sim
directly, and no product file is modified by these tools.

## Scenario definition (fixed unless a run record says otherwise)

| Dimension | Value |
|---|---|
| Hardware | The sandbox VM recorded in each artifact `host` block (CPUs, RAM, arch). Local-run numbers are not comparable to sandbox numbers. |
| Clients | 10 / 25 / 50 / 100 *actual connected* Colyseus clients (distinct dev names `bench-<i>`), sharded into processes of ≤25 (≤4 shards) so no single client process decodes everyone's patches. Fresh server process per scenario. |
| Modes | `idle`: joined, sending nothing (server still ticks 20 Hz, NPCs run, patches broadcast). `moving`: every client sends `move_intent` at 20 Hz, heading rotating every 2 s. |
| Server | Built `apps/server/dist/index.js` on an isolated loopback port with a *constructed* env (`env -i` in run-all): `AUTH_MODE=dev`, no `DATABASE_URL` (in-memory repo), no `LLM_API_KEY` (deterministic `FixtureLlm`). The artifact records `/health`, which must show `"llm":"fixture"`. |
| Network | Loopback inside one sandbox: latency ≈ 0 by construction. These runs measure server/tick/patch cost and CPU scaling, **not** WAN behaviour. Bandwidth is the sandbox netns loopback byte delta during the window (bench traffic dominant; any pre-existing demo in the same sandbox is idle). |
| Warm-up / duration | Join budget (4 s + 80 ms/client, cap 15 s) with movement already flowing, then a 20 s measurement window aligned across shards by wall-clock epoch. Server CPU/RSS/loopback sampled every 250 ms; window CPU% uses first/last in-window samples. |
| Browser | Headless Chromium (Playwright-cache binary), production preview build, **SwiftShader software rendering** — labelled as such in every artifact; never a GPU claim. 1440×810 for the 1-page sample; 640×360 for the 3-page contention sample (3 pages at 1440×810 did not reach `__officeReady` within 180 s on SwiftShader in the 2026-12-12 run). The sampler clicks the production "Join as Maya" gate (`AuthGate.tsx`) like a first-time user before the office mounts. RAF frame deltas at idle and while holding ArrowRight; PerformanceResourceTiming for transferred assets. |
| AI stages | Fixture stack only (0 provider calls): endpoint-stage latencies for health, `/me/day`, project/account status, legacy `/ask`, `/ask/v2` (when enabled), fixture meeting extraction, idempotent replay, pending query — standalone and once under 50 moving clients. |
| Dataset | The seeded in-memory demo records (Acme project `ac0e0003-…0003`). No database is used or touched. |

Metrics per scenario: joined/failed joins + join latency, input→ack latency
(when a patch shows the sent `seq` as `lastSeq`), patch cadence/gaps per
client, patches/s/client, server CPU % (one-core and all-cores), RSS
peak/mean, loopback bytes/s, server `error` codes, disconnects.

## Bandwidth attribution (V2-4A.2)

`transport-count.mjs` (unit-checked by `transport-count.test.mjs`) classifies
every WebSocket frame a bench client receives, before the SDK decodes it:
JOIN_ROOM handshake, initial state (`ROOM_STATE`), patches
(`ROOM_STATE_PATCH`, empty ones counted), `zone_event` room messages, other
room messages by type name, errors/pings. Payloads are never decoded,
retained or printed — only sizes and type names. Frames are bucketed as
`joinWarmup` (before the steady window: joins + initial state + warm-up),
`steady` (the measured window) and `post`. Per category, *protocol overhead*
(the code byte plus any TIMED/UNRELIABLE prefix, the ROOM_DATA message-type
encoding, and JOIN_ROOM token/serializer/reflection-length framing) is split
from *payload* (schema/msgpack/reflection bytes). Client-sent bytes are
counted the same way (by protocol code). The SDK dispatches exactly one
protocol message per WebSocket frame and the server sends one frame per
message, so each frame has exactly one category.

Each scenario artifact gains a `transport` block: phase totals, steady-window
bytes per connected user per second (total and per category), join control
(JOIN_ROOM + initial-state bytes per joined client), and a cross-check of
client WebSocket bytes against **loopback TX only** during the window
(TX counts both directions plus TCP/IP/WebSocket framing in the netns, so the
client WebSocket total should sit below TX by roughly the framing share).
Zone events are counted by a registered handler in `load-clients.mjs`, so the
SDK does not log an unhandled-message warning per event.

## Run it (isolated sandbox recommended)

```bash
pnpm install --frozen-lockfile
BENCH_COMMIT=<measured-sha> bash scripts/v2-baseline/phase4/run-all.sh
# smoke version:
BENCH_LEVELS="10" BENCH_REPEATS="1" BENCH_DURATION_S=8 \
  BENCH_COMMIT=<sha> bash scripts/v2-baseline/phase4/run-all.sh
```

Individual pieces: `run-scenario.mjs` (one room scenario),
`load-clients.mjs` (one client shard), `ai-fixture.mjs` (HTTP stages against
a running bench server), `browser-sample.mjs` (needs the web preview running
with `VITE_SERVER_URL` pointing at the bench server), `assets-inventory.mjs`.
`node --test scripts/v2-baseline/phase4/stats.test.mjs` checks the shared
percentile math.

## Honest limits

- Loopback only: no WAN latency, loss, or jitter; reconnect/degraded-network
  behaviour belongs to 4A.3, not this harness.
- Server and client shards share the sandbox CPUs; per-process CPU is
  reported so contention stays visible, but at saturation the *sandbox* is
  the ceiling, not necessarily a product ceiling on bigger hardware.
- In-memory repo + fixture LLM: database and live-provider costs are
  historical numbers from prior artifacts (cited in the Phase 4 report),
  never re-measured as paid calls here.
- Browser numbers are SwiftShader software rendering on a shared VM.
- The AI "stages" are endpoint totals; internal pipeline sub-stages expose
  no timing on the wire without product instrumentation.
