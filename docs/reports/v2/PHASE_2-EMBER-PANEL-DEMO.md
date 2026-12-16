# Phase 2 Ember panel demo — usable local Ember Ask demonstration

Work package / gate: `docs/v2/PHASE_2_EMBER_PANEL_DEMO.md` (parent: Phase 2 Ask, V2-2C user-experience slice)
Prerequisite commit: `9c52019` (reviewer relevance fix preserved untouched) on branch `codex/v2-0a-baseline`
Status: passed for this slice — the real Ask panel in Chromium answered through the real server to Ember, with visible citations. Cloud Postgres replay and G2/vector gates remain open/unverified.
Model: `muse-ember-1.1` only (Responses transport, effort `low` from local `.env.local`). No Spark/Bedrock calls; historical ledgers and prior artifacts untouched.

## What you can try now

The demo stack is **left running locally** (loopback only):

- Office: <http://localhost:5173/> (signed in as Maya via dev auth `?name=Maya`; Ask panel is the bottom-centre box)
- Server health: <http://127.0.0.1:2567/health> → `{"ok":true,...,"authMode":"dev","llm":"meta","calls":"off"}` (server bound to `127.0.0.1:2567`, web to localhost `:5173`)

Try these exact questions in the Ask panel:

1. `What is holding up Alpha and Beta?` → partial answer citing Alpha's blocked task, naming Beta missing (screenshot 01).
2. `Who owns that blocked task?` → scoped follow-up on Alpha's tasks (screenshot 02).
3. `What is the go-live date for Zorblax Quantum?` → `I don't have a record of that.` (screenshot 03).

Attempt budget honesty: this launcher process has used **5 of its 6** Ember dispatches. One dispatch remains; after it, the launcher refuses further Ember calls and Ask still answers structured questions from deterministic claims (no hidden extra spend). Restarting with the commands below starts a new bounded run with a new journal.

Reproduce from scratch (PowerShell, repo root):

```powershell
# 1) Server: real Ember Responses behind createLlm, bounded journaling transport (DI), V2 + labelled fixture on, in-memory repo
$env:V2_ENABLED="1"; $env:HISTORICAL_FIXTURE="1"; $env:PORT="2567"; $env:WS_PING_RELAXED="1"
node --env-file=.env.local ./apps/server/node_modules/tsx/dist/cli.mjs docs/benchmarks/v2/ember-panel-server.ts --live
# 2) Web (second terminal): http API so the panel calls the real server (not the mock)
$env:WEB_PORT="5173"; $env:VITE_API="http"; $env:VITE_SERVER_URL="http://localhost:2567"
pnpm --filter @office/web dev
# 3) Open http://localhost:5173/?name=Maya&noao&noshadow and ask the three questions above.
#    Or drive the panel automatically (records screenshots + result artifact; observes /ask/v2, never modifies it):
node ./apps/server/node_modules/tsx/dist/cli.mjs docs/benchmarks/v2/ember-panel-drive.ts --live --journal <journal-filename-printed-by-server>
```

Offline checks (no server, no browser, no model calls): run either script without `--live`; both print their caps/instructions and exit 0.

## What was seen in the real panel

Driven in Chromium (Playwright, 1440×900) through the product UI — real `POST /ask/v2` → real server → Ember plan + assertions, deterministic rendering/validation in between. Nothing mocked or intercepted (the driver only observed responses):

1. **`What is holding up Alpha and Beta?` → `partial` (HTTP 200).** Panel answer: `Alpha — Blocked: Waiting on vendor`, claim citation expanded visibly to `current Alpha · current Backend API`, and `Missing evidence: No blocked reason is recorded for Beta in current records; absence of evidence is not evidence of being unblocked.` This is both the supported-blocker demonstration and the comparison/partial demonstration in one question. Screenshot: `docs/screenshots/ember-panel/01-blocker-partial.png`.
2. **`Who owns that blocked task?` → `answer` (HTTP 200).** Scoped follow-up resolved through server-side context to Alpha: `"Design review" is owned by alice`, `"Backend API" is owned by bob`, plus `Blocked: Waiting on vendor`, each with `current` task citations (first expanded in screenshot). Screenshot: `docs/screenshots/ember-panel/02-followup-owner.png`.
3. **`What is the go-live date for Zorblax Quantum?` → `abstained` (HTTP 200).** `I don't have a record of that.` with no invented project. Screenshot: `docs/screenshots/ember-panel/03-unknown.png`.

Data honesty: the running server uses the existing local in-memory demo (seeded Acme records) plus the existing opt-in labelled `HISTORICAL_FIXTURE=1` synthetic Alpha/Beta projects/tasks. No production data was altered and no hidden claims were seeded beyond that existing fixture. This is **not Postgres** and proves nothing about the database path; the in-memory memory store holds no meeting documents in this run, so Q1's evidence is structured current task/project facts (meeting-statement FTS citations were verified in prior in-memory harness runs, not re-demonstrated here).

## Model attempts (this task)

**5 of 6 transport attempts used**, all HTTP 200 / payload `completed`, no retries: Q1 plan+answerV2 (n=1–2), Q2 plan+answerV2 (n=3–4), Q3 plan only (n=5; abstention needs no answerV2 call). Tokens: 5,980 input / 3,256 output (2,534 reasoning), effort `low`, 30s per-attempt timeout, 4000 max output tokens. Every dispatch was appended to the journal (awaited) BEFORE transport, cap checked before dispatch: `docs/benchmarks/v2/ember-panel-demo-attempts-2026-12-11T16-10-52-104Z.jsonl` (5 dispatch + 5 result lines). Full panel record: `docs/benchmarks/v2/ember-panel-demo-result-2026-12-11T16-14-28-684Z.json` (`overallPass=true`, 5/5 assertions). Ember usage is labelled in tokens only (owner free-week instruction); historical Spark ledgers (at least USD18.50/20 reserved) untouched.

Enforcement route: the launcher injects the bounded journaling fetch through `createLlm`'s existing supported `fetch` option and replaces only `deps.llm` — the same bounded-transport pattern as the existing `ember-smoke.ts` harness. No product code changed and no fake responses were produced; after the cap the pipeline's deterministic fallback simply refuses further model output.

## Evidence

- Offline: both new scripts exit 0 with no network/journal/artifact creation; `pnpm exec eslint docs/benchmarks/v2/ember-panel-server.ts docs/benchmarks/v2/ember-panel-drive.ts` exit 0.
- Live server boot: `[ember-panel] ready on http://127.0.0.1:2567 model=muse-ember-1.1 transport=responses effort=low cap=6 ...`; `/health` = `llm:"meta"`. Web (Vite, `VITE_API=http`) ready on `http://localhost:5173/`.
- Live drive (exit 0): `node ./apps/server/node_modules/tsx/dist/cli.mjs docs/benchmarks/v2/ember-panel-drive.ts --live --journal ember-panel-demo-attempts-2026-12-11T16-10-52-104Z.jsonl` → `overallPass=true`; Q1 `partial`, Q2 `answer`, Q3 `abstained`, all HTTP 200; screenshots above inspected visually (answers and expanded citations readable at 1440×900).
- No broad suites run (no product-code change; per brief). No user-visible integration failure was encountered, so no AskPanel/server product fix was needed.

## Deviations

- None from the brief. Pre-existing note (not changed here): `turbo.json` dev passthrough lacks `V2_ENABLED`, and `pnpm dev` does not load `.env.local` into the server — the documented launcher + explicit-env commands above are the supported demo path for this slice; fixing the generic dev path is a separate lead decision (see Requests).

## Files changed

- `docs/benchmarks/v2/ember-panel-server.ts` — bounded live server launcher (offline default, explicit `--live`).
- `docs/benchmarks/v2/ember-panel-drive.ts` — Chromium panel driver + screenshots/result artifact (offline default, explicit `--live`).
- `docs/benchmarks/v2/ember-panel-demo-attempts-2026-12-11T16-10-52-104Z.jsonl`, `docs/benchmarks/v2/ember-panel-demo-result-2026-12-11T16-14-28-684Z.json` — retained live evidence.
- `docs/screenshots/ember-panel/01-blocker-partial.png`, `02-followup-owner.png`, `03-unknown.png` — panel screenshots.
- `docs/reports/v2/PHASE_2-EMBER-PANEL-DEMO.md` (this report), `docs/v2/START_HERE.md` checkpoint bullet.

Files changed outside "Owns": none. No product source, shared contract, dependency, or hosted setting changed; `.env.local` (Ember key, git-ignored) untouched in git; reviewer relevance fix at `9c52019` and all prior artifacts/ledgers preserved.

## Requests

- Owner/lead: restore cloud SSH publickey access so the corrected Postgres replay can run once; until then Postgres parity for the retrieval fixes remains unverified (SSH not retried here, per brief).
- Optional lead decision: add `V2_ENABLED` to turbo dev env passthrough (and document `--env-file` server boot) so plain `pnpm dev` can run the V2/Ember panel without the launcher. Not done here (out of minimal scope; launcher is the bounded path).

## How to verify

- Commands in "What you can try now" above; or with the stack left running: open <http://localhost:5173/>, ask the three questions, expand a claim citation.
- `node ./apps/server/node_modules/tsx/dist/cli.mjs docs/benchmarks/v2/ember-panel-server.ts` and `... ember-panel-drive.ts` (offline, exit 0, no calls).
- Artifact + journal paths above; screenshots in `docs/screenshots/ember-panel/`.

## Open questions

- None for this slice. Remaining release blockers (unchanged): corrected Postgres replay unverified until SSH is restored; original broad quality/vector gates and G2 review remain open. This slice does not close G2.

Next: stop at delivery (per brief). Next task ID: none assigned; await lead/owner direction (SSH restoration → one zero-call Postgres replay → G2 review).
