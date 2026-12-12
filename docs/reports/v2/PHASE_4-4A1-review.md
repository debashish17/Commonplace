# V2-4A.1 interim review, 13 December 2026

## Final review of 81abd39

Accepted as a development baseline for 4A.2. G4 remains open. Rechecked all 16 committed summaries against shard join counts, peak player counts, errors, departures and outstanding inputs, and recomputed moving acknowledgement p95. The figures below stand. Both original AI artifacts contain only abstentions for Ask V2.

The single 1440×810 browser reached ready in 86.9 seconds with only six idle frame samples on SwiftShader. Three 640×360 pages reached ready in 97–105 seconds, with four samples each and no recorded join identity. The three-page full-resolution attempt timed out. These prove limited software-renderer behaviour only. They cannot establish distinct active users, laptop FPS or 100-avatar performance.

Correction to the proposed cause in the delivery report. The installed Colyseus SchemaSerializer checks for changes and encodes deltas. A call to broadcastPatch does not prove that every field of every player was resent. The measured growth warrants attribution of socket bytes before product changes. Avoid reducing update cadence by distance without a contract decision.

**Partial.** Reviewed OpenCode's working tree and Docker Cloud artifacts for product revision 6e8e5f1 while measurement was still running. No product optimisation has been accepted.

## Connected clients

The reviewer checked all 16 aggregate files against the client shards. Each level ran twice idle and twice moving, 20 seconds per measurement on the same Linux host (4 reported CPUs, 7,964 MB memory, Node 22.22.1). All requested clients joined, with zero recorded departures, client error codes or outstanding measured inputs after settling. Recomputed moving p95 from the pooled raw acknowledgement samples matched the reported values. Five local stats tests passed.

| Moving clients | Ack p95, runs 1 / 2 | Loopback TX, MB/s, runs 1 / 2 | Server CPU, % of one core, runs 1 / 2 |
| --- | --- | --- | --- |
| 10 | 51 / 51 ms | 0.070 / 0.068 | 5.26 / 5.21 |
| 25 | 52 / 51 ms | 0.313 / 0.299 | 5.36 / 5.16 |
| 50 | 51 / 51 ms | 1.081 / 1.070 | 5.97 / 5.16 |
| 100 | 50 / 51 ms | 4.236 / 4.177 | 10.63 / 11.13 |

The movers sustained about 19.95 acknowledged inputs per second per client. The strongest scaling concern is traffic, up 3.9 times from 50 to 100. Loopback TX includes both sides and other local processes. Adding RX again double counts traffic. Measure actual per-socket payloads before attributing growth to patches or zone broadcasts. The SDK clients emit unhandled zone-event warnings under movement. Count those messages without logging each one. Separate steady-window sends from warm-up sends. No WAN, GPU, LiveKit, sustained-capacity or production claim follows from this ladder.

## Ask timing correction

Both original Ask V2 groups returned 15 abstentions out of 15. The original concurrent server also reported a port collision. I started a fresh isolated in-memory fixture server on 3496, with V2 enabled and no credentials. I sent each question once to warm up and 15 times sequentially, then repeated with two groups of 25 moving SDK clients. Both groups completed with 25 joins and 4,500 patches each.

| Question | Result across both conditions | Median idle / moving |
| --- | --- | --- |
| What is the status of the Acme project? | 30 abstentions | 1.99 / 1.08 ms |
| What is the status of the Acme Payments Integration project? | 30 answers with one claim each | 1.29 / 1.03 ms |

This measures local fixture HTTP response time and answer kind only. It does not grade truth, measure model latency or establish a speedup under load. Preserve both questions as distinct paths. The short form merits a product review for clarification behaviour.

## Next

Finish the browser sample, retain the raw measurements and correct the benchmark labels before choosing 4A.2. The original run logged a post-write RSS reporting exception. Verify the corrected runner exits cleanly on a smoke run. Keep the current simulation rate and visual design until profiling identifies a specific change.
