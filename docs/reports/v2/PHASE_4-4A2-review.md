# Phase 4A.2 review of 33908ad

**Provisional.** The measurements support the bandwidth improvement. Compatibility and full checks remain open. No release approval.

Recalculated received bytes from steady frame totals divided by joined clients and 20 seconds, averaged across two moving trials. All twelve idle and moving runs had the requested number of mapped clients and no recorded client errors, departures or outstanding measured inputs. Recomputed pooled moving p95 from the shard samples.

| Movers | Received bytes/s/person before | After | Saving | Ack p95 before and after |
| --- | ---: | ---: | ---: | --- |
| 50 | 16,378 | 14,690 | 10.3% | 50/51 ms to 51/49 ms |
| 100 | 35,505 | 32,383 | 8.8% | 54/53 ms to 54/53 ms |

Patch-only savings at 100 were 9.1%. The 20 Hz cadence held. This excludes media and lower-level network overhead. The trials were local to one Docker machine.

**Scope exception.** Replacing Colyseus number with float32 changes binary decoding metadata for player and NPC movement and appearance height. This exceeded the brief's no-wire-change instruction. The product SDK uses reflected schemas on join. The installed generic encoder already chooses float32 for fractional values within its tolerance, and small integers are exactly representable. Neither fact alone proves old-session reconnect compatibility. Do not assume a fixed-schema client or a live session can consume new bytes without a fresh handshake.

The implementer reports 59 room checks and 25 prediction/interpolation checks passed. Two full multiplayer browser attempts timed out on page two. The single-browser join passed. The full server suite reported 22 database failures on a schema missing current columns. Recheck using isolated migrated Postgres. G4 stays open.
