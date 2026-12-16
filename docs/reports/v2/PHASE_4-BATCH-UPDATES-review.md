# Lead review of d895f12 and e489a5d

Accept batching as a scoped improvement. I compared the raw production browser results, the unchanged harness and both passing browser logs. The dispersed sample went from 77 visible labels versus 14 projected after 265.8 seconds to 23 versus 14 after 52.1 seconds. The existing tolerance is ten labels. This is a smaller discrepancy, with no proof of exact per-avatar agreement or interactive responsiveness.

Crowded median frame intervals were 6.90 seconds before and 7.57 seconds after, four samples each on SwiftShader. No crowded frame-rate improvement established. Keep the current assets and visual quality. G4 remains open. Continue with the outstanding degraded-network scenario separately from rendering.
