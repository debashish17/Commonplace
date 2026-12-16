# V2-3B.1 media controls — browser proof

Harness: `media-controls.mjs` (this directory). Run it only in the existing
Docker Cloud sandbox `sbx_001m8gx71gkcpwdnhzr24mn3ezg`, from a checkout of
the task commit with dependencies installed, on isolated ports:

```bash
node docs/benchmarks/v2/phase3b-media-controls/media-controls.mjs \
  --server-port 3832 --web-port 5814
```

Exit 0 = `media-controls-pass` (all core checks in the recorded run).
Outputs: `result.json` plus `screenshots/*.png` (share on with a peer tile,
share stopped, browser-side stops, the gated picker waiting state, the
fenced late consent in the new room, and clean re-entry).

Controlled adapters: media is the DEV MockRoom adapter
(`__callsDebug.useMockRoom`); the picker/permission waits are harness gates
on the mock room's setters (`gateNextMedia`), the browser-side stops are
the mock's stop-from-browser seams, and the second participant is a
debug-injected peer snapshot. The token endpoint, call panel, store and
status echoes are the real product paths, against a real isolated server
with throwaway loopback LiveKit config. No hosted LiveKit is contacted and
the native picker UI is never driven — see `limits` in `result.json`.
