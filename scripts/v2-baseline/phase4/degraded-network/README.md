# Phase 4A.3 degraded-network harness

Verification-only tools for `docs/v2/PHASE_4_DEGRADED_NETWORK.md`. No product
files are changed. Everything runs in the Docker Cloud sandbox
`sbx_001m8gx71gkcpwdnhzr24mn3ezg` on isolated loopback ports (server 3067,
relay 3068 by default); the shared demo (5173/2567) and the machine network
settings are never touched — the relay binds 127.0.0.1 only. No new
dependencies, no paid/provider calls (FixtureLlm), no LiveKit/media.

| File | Purpose |
|---|---|
| `relay.mjs` | Isolated loopback TCP relay. Raw byte-stream proxy (HTTP matchmaking and WebSocket both pass through unparsed); per-direction, per-connection bounded delay (base + seeded uniform jitter) with a monotonic release clamp so byte order is preserved under jitter; queue bound pauses the source socket and a slow destination write pauses the pump, so backpressure propagates. Records the *actual* applied per-chunk delay. No loss/reordering/duplication/bandwidth cap — those are different impairments and are not modelled. |
| `relay.test.mjs` | `node --test` checks: byte order + delay bounds through the relay to an echo server, and intact delivery with source pauses under a burst against a tiny queue bound. |
| `degraded-network.mjs` | Two matched sessions against the built server + real SDK transport, 100 clients each (see below). |

## What the run measures

- **normal**: 100 direct clients. **delayed**: the same 100 indices, except
  13 impaired clients (movers 0–9, room-A sender 80, receiver 82 in
  `meeting_a`, receiver 92 in `meeting_b`) connect via the relay
  (default 75 ms base + 0–50 ms jitter per direction). The other 87 are
  unmodified direct controls in the same session; cohort B (movers
  10–19, direct in both sessions) is the matched mover control.
- 20 movers at the product 20 Hz with rotating headings; movement
  acknowledgement = send until a state patch shows the player's
  `lastSeq` reaching that seq (same definition as 4A.1/4A.3).
- Caption probes (synthetic interim `caption_send`, `final:false`) from
  `meeting_a` and `meeting_b` during the movement window; delivery
  delay per sender-route → receiver-route path, completeness against
  the zone members at tally time, and isolation (no receipt by a client
  whose zone at receipt was not the probe room).
- Convergence: after motion stops, each mover sends one final
  zero-direction intent; timed until its own state acks that seq **and**
  an independent direct observer sees the same final seq/position,
  with a stability recheck after a pause.
- Added round-trip delay: raw loopback health round trips direct vs
  through the relay (median difference), plus the relay's measured
  per-chunk applied delays.
- Errors (message codes), unexpected leaves (SDK reconnection is
  disabled in the harness so leaves are counted, not masked), join
  latency by route, players-seen.

Serving labels kept distinct in every artifact: **delayed transport**
(this relay) ≠ the earlier **sender pause** (client-side simulation in
4A.3) ≠ **packet loss/reordering** (not modelled; loopback TCP is
loss-free and ordered) ≠ **reconnect** (not exercised) ≠ **real WAN**
(single sandbox, loopback, co-resident load generator).

## Run order (inside the sandbox, isolated checkout of the measured commit)

```bash
pnpm install --frozen-lockfile
pnpm --filter @office/server build
node --test scripts/v2-baseline/phase4/degraded-network/relay.test.mjs
node scripts/v2-baseline/phase4/degraded-network/degraded-network.mjs \
  --port 3067 --relay-port 3068 --commit <measured-sha> \
  --move-ms 20000 --base-delay-ms 75 --jitter-ms 50 --seed 12345 \
  --out docs/benchmarks/v2/phase4-degraded-network/degraded-network.json
```

Short smoke (harness iteration only, not evidence): same command with
`--move-ms 6000` and a `-smoke` output name.

Exit codes: 0 = no failed checks, 3 = finished with failed checks
(artifact still written, failures preserved), 2 = fatal (artifact with
`fatal` still written when possible).
