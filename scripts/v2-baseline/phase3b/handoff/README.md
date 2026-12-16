# V2-3B.3 automatic handoff — verification harnesses (sandbox only)

These scripts prove the integrated meeting-end workflow. They run ONLY
inside the Docker Cloud sandbox (`sbx_001m8gx71gkcpwdnhzr24mn3ezg`)
against a disposable database and isolated ports. Nothing here is
product code; never deploy `handoff-server.mts`.

## What is real vs simulated (both harnesses)

- REAL: built server process, office-room socket transport, call
  admission, durable transcript store (transport proof) / in-memory
  session buffer (browser proof), `POST /meetings` live-end handling
  (bounded drain, participant checks, replay/coalescing), meeting
  pipeline grounding/mapping, approvals drawer UI, approval records,
  repository/RSL reads, Ask V2 deterministic pipeline (browser proof).
- SIMULATED (labelled): speech is synthetic scoped segments / the DEV
  recognizer double (`__callsDebug.emitCaption`); media is the mock
  room adapter over a throwaway loopback LiveKit config (never
  connected to hosted LiveKit); extraction in the browser proof is the
  injected canned response from `handoff-server.mts` (delayed 8s so
  the processing window is observable) — no provider is contacted.
  The transport proof uses the deterministic FixtureLlm on the exact
  Acme fixture transcript.

## Transport-level proof (`verify-handoff.mts`)

Two phases against one disposable Postgres database, with a real
server-process restart between them:

```
bash scripts/v2-baseline/phase3b/handoff/db-setup.sh phase3b3_handoff
bash scripts/v2-baseline/phase3b/handoff/run-integrated.sh phase3b3_handoff
python3 scripts/v2-baseline/phase3b/handoff/extract-artifacts.py /tmp/handoff-run.log
```

`run-integrated.sh` assembles `DATABASE_URL` from the sandbox
Supabase container env in-process (never printed), starts the built
server on port 2671 (override `HANDOFF_PORT`), runs `main`, restarts
the process on the same DB, runs `restart`, and cleans up its own
process and the `apps/server/verify-handoff.mts` copy.

Covered: in-flight final included by the bounded drain after a peer
disconnect; a non-ending peer's delayed final sent after the drained
announcement still lands in the snapshot; drained+closed announcements; exact fixture save;
reject-leaves-records-unchanged + approve-applies (seen by the second
participant); outsider denial; simultaneous ends + retry converge on
one meeting (SQL count); empty end saves nothing; gapped capture
refuses with `409 live_transcript_incomplete`, then completes after
restart by filling the gap (recovered transcript in serverSeq order;
retry of the first end replays the original).

## Browser proof (`browser-handoff.mjs`)

```
node scripts/v2-baseline/phase3b/handoff/browser-handoff.mjs \
  --out docs/benchmarks/v2/phase3b-handoff/browser-result.json \
  --shots docs/benchmarks/v2/phase3b-handoff/screenshots \
  --server-port 3813 --web-port 5813
```

Adapted from the proven 3B.1 `approval-downstream.mjs`. Two pages
speak their lines, Maya emits one more final and clicks the call-bar
End in the same instant (client flush + server drain must save it),
Arjun clicks his panel End while processing is still in flight, both
see processing/saved states, Arjun opens review directly, Maya
rejects the suggestion and approves the confirmed date in the real
drawer, Arjun's fresh Ask cites the approved value, and an outsider
API read/end is denied. Exit 0 = `handoff-pass-simulated-extraction`.

Artifacts land in `docs/benchmarks/v2/phase3b-handoff/` (result JSON,
integrated phase JSONs, screenshots). All harnesses record statuses,
counts and timings only — no tokens, keys or Authorization values.
