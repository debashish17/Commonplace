# V2-3B.1 join recovery — browser proof

Harness: `join-recovery.mjs` (this directory). Run it only in the existing
Docker Cloud sandbox `sbx_001m8gx71gkcpwdnhzr24mn3ezg`, from a checkout of
the task commit with dependencies installed, on isolated ports:

```bash
node docs/benchmarks/v2/phase3b-join-recovery/join-recovery.mjs \
  --server-port 3831 --web-port 5813
```

Exit 0 = `join-recovery-pass` (11/11 core checks in the recorded run).
Outputs: `result.json` plus `screenshots/*.png` (prompt, after Cancel,
timeout with Try again, live listen-only — captured at stable states).

Controlled adapters: the first `/calls/token` request per scenario is
stalled on a Playwright route gate; media is the DEV MockRoom adapter
(`__callsDebug.useMockRoom`); the token endpoint, call panel, store and
status echoes are the real product paths. No hosted LiveKit is contacted.
The cancel scenario lengthens the join bounds to 60s through the DEV
`__callsDebug.setJoinTimeouts` setter so the click lands first; the timeout
scenario runs in a fresh page under the product 10s token bound. The
room-connect stall and pending-microphone-permission cases are covered by
controlled-adapter unit tests in `apps/web/src/calls/store.test.tsx`.
