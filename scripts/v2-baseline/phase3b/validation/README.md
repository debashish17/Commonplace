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

## Guarded live run — resume checkpoint (updated 16 December)

Lead authorised ONE hosted attempt (allowance
`COMMONPLACE_HOSTED_ALLOWANCE_MINUTES_PER_PARTICIPANT=12.4` cumulative:
existing ledger 7.4/participant + planned 5 = 12.4; dashboard verified
4982 included minutes remain). The launch aborted BEFORE any LiveKit
connection: the harness's own `/calls/token` route intercept also caught
the page-side admission fetch and answered 503 "grants not ready".
Consumed: 0 connected minutes, 0 mints (signer saw no marker), 0 bridge
dispatches (agent ready only), ledger unchanged. Per "no hosted second
attempt" the corrected launch was NOT made; it needs lead re-authorisation
as a single connected attempt under the same cap.

Fix (proven non-hosted by `diag-admission.mjs`, result
`diag-admission.json`): admission fetches are issued Node-side with
`Bearer dev:<name>` (the page intercept only ever fulfils the store's
join fetch). Resume sequence once re-authorised:

1. Local: start `bridge-watch.mjs --live` and `signer-watch.mjs --live`
   (latter with `COMMONPLACE_HOSTED_ALLOWANCE_MINUTES_PER_PARTICIPANT=12.4`
   in its env; guard runs before any credential read).
2. Sandbox: `launch-live.sh` (isolated checkout at the committed
   revision), which runs `run-live.sh` -> disposable DB
   `phase3b3_livevalrun` -> `live-run.mjs`. Admission returns the
   server-issued `live:` session; the signer mints 300s grants restricted
   to one unique private room with that session id as metadata; join
   clicks fulfil with hosted grants; captions/extraction flow through
   the mailbox bridge; hard stop at 5 connected minutes from the first
   join click; both Leave right after the End response (connected
   minutes recorded then).
3. Verify: two speakers attributed, exactly one meeting, rejection of
   the suggestion, approval of the confirmed date, fresh cited Ask,
   outsider denied; record stage timings, participant minutes, model
   attempts/usage (no tokens/credentials). Clean up grants/markers/
   mailbox files and the disposable DB (wrapper drops it).

## Bounds

One private room, two synthetic participants, audio only, synthetic
project data and speech. No new services, dependencies, public exposure,
accounts or provider-settings changes. Browsers stay light (640x360,
preloaded, frozen non-acting page) on the 4-vCPU sandbox.
