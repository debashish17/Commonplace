# Phase 2 Ember finish — multi-project blockers

Work package / gate: `docs/v2/PHASE_2_EMBER_FINISH.md` (parent: `PHASE_2_MULTI_PROJECT_BLOCKERS.md`)
Prerequisite commit: `90e6a6d` (assignment); corrections at `49d91b7` preserved
Status: partial — local product story and live Ember evaluation verified; corrected Postgres replay remains unverified (cloud SSH). Overall G2 remains open.
Model: `muse-ember-1.1` only (coding session and live product evaluation). No Spark, Bedrock or fallback provider calls.

## Done

- Inspected and exercised the current Ask code before changing it. The deterministic multi-project logic from `1778a64`/`49d91b7` already: resolves paraphrases (“holding up”), fetches per-project explicitly linked meeting statements, emits separately prefixed claims, distinguishes current task facts (`Blocked:`, authority `current`) from meeting statements (`Meeting statement:`, authority `statement`, revision-bound excerpt/offsets), and returns `partial` with a named missing project instead of equating absence with “not blocked”. No redesign was needed for that story.
- Fixed one significant live-path citation gap found by exercising a well-formed model statement assertion (also visible in the Dec 7 live artifact `mp-03`, whose meeting claim had no excerpt/offsets): `finishAskV2` in `apps/server/src/ask/v2/pipeline.ts` rendered model assertions from bare id/revision refs, dropping `excerpt`/`startOffset`/`endOffset`/`approverName` from the collected evidence. Rendering now carries those exact citation fields through. Deterministic claims were already correct; in multi-project questions incomplete model assertions still fail closed to the deterministic per-project claims.
- Added focused local behavior checks in `apps/server/src/ask/v2/multi-project.test.ts` (in-memory harness with an all-term filter modelling Postgres `plainto_tsquery`; explicitly not a Postgres result): two-project cited answer with meeting-only Globex and unlinked misleading meeting excluded; partial preserving Acme while naming Initech missing; partial retained with a well-formed model statement assertion; exact meeting citation fields preserved when a model statement is rendered (regression for the fix above).
- Ran a bounded live Ember evaluation through the existing pipeline validation using the Responses API (`https://api.meta.ai/v1/responses`, temporary `LlmClient` adapter over fetch, 30s timeout, evaluation cap 6 calls, Zod validation in the pipeline, synthetic records only). Artifact: `docs/benchmarks/v2/ember-multi-project-result.json`.

## Before / after example (user-facing)

Before (Dec 7 archived live run, incorrect fixture links): “What is holding up Acme Payments and Initech Portal?” returned `answer`, giving Initech a meeting statement taken from a noise meeting that had been wrongly linked to Initech.

After (corrected fixture, this delivery — local deterministic checks and live Ember):
“Acme Payments Integration — Blocked: Waiting on the vendor fix. Acme Payments Integration — Meeting statement: Acme Payments integration is stuck waiting on payment provider API … Globex CRM — Meeting statement: Globex CRM held up by search reindex …” for Acme + Globex (`answer`, separately cited, current vs statement authority distinct).

For Acme + Initech the answer is `partial`: Acme’s blocked task and meeting statement are preserved, and the missing list explicitly says “No blocked reason is recorded for Initech Portal in current records; absence of evidence is not evidence of being unblocked.” The live Ember partial run also included one extra supported claim, “Acme Payments Integration Go-live is 2026-11-15” (its plan added a status intent); it is a current milestone fact, not a blocker reason, and is recorded as observed in the artifact.

## Evidence

- Focused tests: `pnpm --filter @office/server exec vitest run src/ask/v2/multi-project.test.ts src/ask/v2/expansion.test.ts src/ask/v2/pipeline.test.ts` — 3 files, 22 passed (prior independent 18 plus 4 new). Exit 0.
- Scoped lint: `pnpm --filter @office/server exec eslint src/ask/v2/pipeline.ts src/ask/v2/multi-project.test.ts` — exit 0, no problems.
- Typecheck: `pnpm typecheck` — turbo 3 successful (server executed; web/shared cache hits). Server typecheck re-run after the final test rewrite — exit 0.
- Live Ember Responses probe (1 call, synthetic “ok” prompt): HTTP 200, model `muse-ember-1.1`, 2.9s, usage 18 input / 46 output (32 reasoning).
- Live Ember evaluation (5 calls, all HTTP 200; plan 5.6–8.8s, answerV2 6.6–7.9s incl. one pipeline validation retry): totals 6,154 input / 6,853 output (6,345 reasoning) tokens. Two-project question: `answer` in 16.8s with per-project citations and offsets retained. Partial question: `partial` in 20.0s with Initech explicitly missing. Incl. probe: 6 Ember transport attempts total. Full call/result log in `docs/benchmarks/v2/ember-multi-project-result.json`.
- Cloud SSH checked once with the established pinned certificate/key/hosts (BatchMode, IdentitiesOnly, StrictHostKeyChecking): `Permission denied (publickey)`, exit 255. No repeated retries or cloud rebuild. Local Docker is unavailable and no `DATABASE_URL` is configured locally, so the corrected Postgres runner (`docs/benchmarks/v2/multi-project-blockers.ts`, zero-provider-call saved-plan replay) was not run and was not weakened; in-memory results are not claimed as Postgres.

## Budget truth

Historical Spark reservations are untouched: reviewer-restored total is at least USD18.50/20, actual billing unknown; the paid Spark runner remains disabled (`--live` still refused). No ledger was truncated, reset or rewritten, and `truncate_ledger.mjs`/`restore_ledger.mjs` were not run. Ember usage above is labelled in tokens separately under the owner’s free-week instruction; no USD reservation was invented for it and historical budget text was not rewritten.

## Deviations

- Live Ember’s partial-question plan added a supported go-live date claim beyond the blocker scope (see artifact). Not a correctness failure for the cited facts, but noted.
- In multi-project questions, well-formed model statement assertions do not replace the deterministic claims (completeness fail-closed); final text is the deterministic per-project rendering. This is pre-existing accepted behaviour, retained.
- The temporary Ember Responses adapter used for evaluation was a scratch harness (removed after the run, numbers preserved in the artifact); product `MetaLlm` still speaks Chat Completions to Spark. Productizing an Ember Responses adapter would be a separate lead-assigned change, not done here.

## Files changed

- `apps/server/src/ask/v2/pipeline.ts` — preserve excerpt/offsets/approver in rendered model-assertion citations (+7 lines).
- `apps/server/src/ask/v2/multi-project.test.ts` — new focused multi-project/partial/citation tests.
- `docs/benchmarks/v2/ember-multi-project-result.json` — live Ember evidence artifact (synthetic records).
- `docs/reports/v2/PHASE_2-EMBER-FINISH.md` — this report.
- `docs/v2/START_HERE.md` — current-checkpoint update.

Files changed outside "Owns": none. Untracked helpers, screenshots and historical docs preserved untouched.

## Requests

- Owner/lead: restore cloud SSH publickey access (pinned certificate/key) so the corrected zero-call Postgres replay can be run once. Until then that acceptance item stays unverified.

## How to verify

- `pnpm --filter @office/server exec vitest run src/ask/v2/multi-project.test.ts src/ask/v2/expansion.test.ts src/ask/v2/pipeline.test.ts`
- `pnpm --filter @office/server exec eslint src/ask/v2/pipeline.ts src/ask/v2/multi-project.test.ts`
- `pnpm typecheck`
- Postgres replay (requires real Postgres + restored SSH): run the default replay mode of `docs/benchmarks/v2/multi-project-blockers.ts` in the disposable cloud checkout; it asserts the corrected `mp-04-lacking` partial case with zero provider calls.

## Open questions

- Should the product server later serve Ember via a Responses adapter behind the existing `LlmClient` interface, replacing the Spark Chat Completions configuration? Not decided or implemented in this task.
- Original broad quality/vector gates remain open; this FTS + Ember diagnostic slice does not close them and does not claim semantic/vector quality.

## Product readiness verdict

Accepted for this bounded slice: two-project blocker answers with separate citations, meeting-only reasons distinguished from current approved/task records, unlinked misleading meetings excluded, scoped follow-up (previously accepted), and partial answers preserving the supported project while explicitly naming the missing one — verified locally (deterministic + model-assertion paths) and once live with Ember 1.1 on the in-memory harness. Remaining release blockers: (1) corrected Postgres replay unverified until SSH access is restored; (2) original vector/held-out quality gates and G2 review remain open. Finite recommendation: restore SSH, run the corrected saved-plan Postgres replay once (zero provider calls), then take this slice to G2 review without broadening scope. No deployment, push or Phase 3 started.

Next: stop here (per assignment). Next task ID: none assigned; await lead/owner direction after SSH restoration.
