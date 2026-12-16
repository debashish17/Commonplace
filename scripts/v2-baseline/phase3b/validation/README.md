# V2-3B live validation harness (guarded; LiveKit leg held)

`docs/v2/PHASE_3B_LIVE_VALIDATION.md`. This directory is the only code this
task owns, plus `docs/benchmarks/v2/phase3b-validation/**` and
`docs/reports/v2/PHASE_3B-LIVE-VALIDATION.md`. No product code changes.

## Topology (no secret ever leaves the owner's machine)

```
local bridge-agent.mts (owner machine, reads .env.local there ONLY)
  └─ stdio JSON-lines, op=extractMeeting only, max 2 dispatches,
     Ember-only family check, journal-before-dispatch (hash/counts)
        ▲
local bridge-exercise.mts — spawns the agent, runs the REAL
processMeeting pipeline over the exact synthetic transcript
        │
        └─ bridge-extraction.json (raw synthetic extraction, no secrets)
             │  sbx cp into the sandbox checkout (synthetic data only)
             ▼
sandbox validation-server.mts — LlmClient seam replays that extraction;
LLM_API_KEY empty in the sandbox; cloud server contacts no provider
        │
sandbox preflight.mjs — two light browsers (640x360, preloaded), MockRoom
media (simulated), recognizer double (simulated speech input), REAL
admission / caption transport / one-meeting save / drawer / Ask.
```

Stage labels are recorded in every result JSON. Nothing here connects to
hosted LiveKit, mints tokens, reads LiveKit credentials, exposes a port or
transfers a secret. The guarded hosted run (below) is a separate, held step.

## Run order

1. **Bridge exercise (local, owner confirmed Ember is free for this run):**

   ```powershell
   node --import ./apps/server/node_modules/tsx/dist/loader.mjs `
     scripts/v2-baseline/phase3b/validation/bridge-exercise.mts --live
   ```

   Without `--live` it refuses and dispatches nothing. Outputs land in
   `docs/benchmarks/v2/phase3b-validation/` (`bridge-exercise.json`,
   `bridge-extraction.json`, `bridge-journal.jsonl`).

2. **Cloud setup (sandbox `sbx_001m8gx71gkcpwdnhzr24mn3ezg` only):** fresh
   `git archive` checkout into an isolated tree (e.g. `Commonplace-liveval`),
   overlay these validation scripts, `pnpm install --frozen-lockfile`,
   `pnpm build`, transfer `bridge-extraction.json` in, then:

   ```bash
   bash scripts/v2-baseline/phase3b/validation/run-preflight.sh
   ```

   The runner creates/drops disposable DB `phase3b3_liveval` (guarded
   `db-setup.sh`), never prints the DB password, and leaves the shared
   demo (5173/2567) alone. Ports: server 3815, web 5815 (loopback).

3. **Speech support leg (sandbox, independent):** reuse the proven
   `scripts/v2-baseline/phase3b/spoken/speech-probe.mjs` on a synthetic
   fake-mic WAV (`make-clips.mjs` regenerates clips). One bounded attempt;
   a failure is recorded, never loop-retried.

## Guarded live run — executed 16 December; retest `301cd6a` PASS (see report)

Retest `runpyjbst` after the milestone-matching repair: `live-pass`
16/16 (persisted 2026-12-12 + cited Ask), 0.85 min/participant,
cumulative ledger 9.06. Artifacts under
`docs/benchmarks/v2/phase3b-validation/retest-301cd6a/`.

First launch aborted pre-connect (own intercept caught the admission
fetch; 0 minutes/0 mints). Lead re-authorised the original single
connected attempt from the corrected checkpoint. It ran once
(`live-partial` 14/16): real hosted audio both directions, real
recognizer finals with correct speakers, exactly one `live:` meeting,
actual-transcript mailbox extraction (1 Ember call), suggestion
rejected in the drawer, outsider denied — but approval of the confirmed
date was blocked server-side ("no matching record": ASR "go live" did
not match milestone `Go-live`), so the record/Ask correctly stayed at
2026-11-15. Connected time 0.81 min/participant.

Guards used: pre-launch rechecks (ledger seed-only, 0 rooms, no
watchers/grants, ports free); persistent one-use reservation in the
local ledger (`signer-watch.mjs`, written before minting, only after
both admissions confirmed, reconciled in place to actual — cumulative
now 8.21/participant); hosted-guard deadline plus an independent
300 s timer hard-cutoff in `live-run.mjs`. No retry was made.

## Bounds

One private room, two synthetic participants, audio only, synthetic
project data and speech. No new services, dependencies, public exposure,
accounts or provider-settings changes. Browsers stay light (640x360,
preloaded, frozen non-acting page) on the 4-vCPU sandbox.
