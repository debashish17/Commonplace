# V2-3B.1 camera visibility — benchmark harness

Controlled 20-person call (local user + 19 remote camera peers) in a real
Chromium page against a real isolated server, media via the DEV MockRoom
adapter. The harness auto-detects the build under test:

- **Before** (no `cameraVisibility` debug hook): measures the unbounded
  baseline — every remote camera tiled. `before-result.json` +
  `screenshots/before-19-tiles.png` record 19 peers / 19 tiles on the
  parent commit (`22e5726`).
- **After**: asserts at most four remote cameras subscribed/delivered,
  paging with wrap, everyone listed by name with hidden-vs-off state,
  collapse/page-hidden pause (zero subscriptions) and restore, join/leave
  sliding, screen-share/local-camera/microphone preservation, and clean
  Leave with no cross-room paging carryover. `result.json` classifies
  `camera-visibility-pass` (10/10).

Run in the Docker Cloud sandbox checkout (dependencies installed):

```bash
node docs/benchmarks/v2/phase3b-camera-visibility/camera-visibility.mjs \
  --server-port 3841 --web-port 5821
```

The counts are **simulated subscription decisions and DOM tile counts** on
the mock adapter — not real bandwidth, FPS, or a hosted LiveKit run. The
live adapter's `setSubscribed` decisions are proven by controlled-fake
unit tests (`apps/web/src/calls/liveRoom.test.ts`). Page-hidden uses
Chromium's `Emulation.setPageVisibilityOverride` when available, else a
dispatched `visibilitychange` through the same store listener (the method
used is recorded in `result.json`).
