# Phase 2 Ember retrieval repair — live two-project miss fixed

Work package / gate: `docs/v2/PHASE_2_EMBER_RETRIEVAL_REPAIR.md` (parent: Phase 2 Ask, V2-2B/2C slice)
Prerequisite commit: `565134e` (reviewer transport/body fixes preserved untouched) on branch `codex/v2-0a-baseline`
Status: passed for this slice — offline regression tests and one bounded live check pass; cloud Postgres replay and G2/vector gates remain open/unverified.
Model: `muse-ember-1.1` only. No Spark/Bedrock calls; historical Spark ledgers untouched.

## Done

- Diagnosis (captured live, see Evidence): Ember's generated phrases for "What is holding up Acme Payments Integration and Globex CRM?" were `held up blocking`, `delay stuck waiting`, `blocked dependency issue` — under all-term matching every phrase returned zero hits, and base `blocked` hit only the unlinked misleading meeting. Reproduction also confirmed offline with saved live-style plans (`held up stuck`, `Globex CRM blocked`, `CRM progress stuck`, omitted `searchQueries`): all returned `partial`, missing the explicitly linked Globex statement.
- Product fix in `apps/server/src/ask/v2/pipeline.ts` (why_delayed transcript retrieval only; no schema/contract/dependency change, `meta.ts` adapter untouched):
  - Expanded phrases are decomposed into bounded single-term FTS queries (≤12 terms, length ≥3) alongside the original phrases and base `blocked`, so each term can match on its own under all-term (Postgres `plainto_tsquery`) semantics instead of requiring every bundled synonym in one statement.
  - Each requested project's name tokens are issued as bounded per-project single-term queries (≤12 total), covering statements that name their project when no generated term matches — including when the plan omits `searchQueries`.
  - Hits are collected into per-project buckets (≤10/project, link-checked once per meeting) and round-robin merged (≤30), so one project's hits cannot starve another's. Explicit project links remain the only attribution/scope gate: unlinked meetings are still excluded, statement authority and exact excerpt/offset/revision citations are unchanged, and a project with no linked evidence still yields an honest `partial` missing entry.
- Runner (`docs/benchmarks/v2/ember-smoke.ts`): cap lowered 8 → 6 attempts for this task; new timestamped artifact + dispatch journal per run (prior artifacts never overwritten); journal appended (awaited) BEFORE each transport dispatch; generated plans and executed FTS queries/hits captured in artifact `diagnostics`. Fixed one pre-existing `any` lint error in the counting fetch while touching the file.

## Evidence

- New regression tests fail before / pass after: `multi-project.test.ts` +3 cases (bundled-synonym/entity phrases; entity-only phrases with no matching term; omitted `searchQueries`) — before fix all three returned `partial`.
- Focused suite (exit 0): `vitest run src/ask/v2/` — 68 passed, 5 skipped (Postgres historical, no reachable DB; not converted to passes). Server `typecheck` exit 0; scoped lint exit 0 on `pipeline.ts`, `multi-project.test.ts`, `ember-smoke.ts` (full-repo lint not run per brief; pre-existing errors in untouched files remain as previously reported).
- Single bounded live check (exit 0): `node --env-file=.env.local ./apps/server/node_modules/tsx/dist/cli.mjs docs/benchmarks/v2/ember-smoke.ts --live --ask-only` — **4 of 6 attempts used**, all HTTP 200/completed, 4,910 input / 2,819 output tokens (2,306 reasoning), effort `low`, 30s/4000-token caps. Artifact `docs/benchmarks/v2/ember-retrieval-repair-2026-12-11T15-58-51-133Z.json` with `overallPass=true`: Q1 `answer` citing Acme blocked task (current) plus linked Acme and Globex meeting statements verbatim with revision 2 / offsets 0..length / statement authority, misleading unlinked meeting excluded; Q2 `partial` preserving Acme while naming Initech missing. Diagnostics confirm the mechanism: all three generated phrases hit nothing; decomposed `held` hit Globex-linked, `stuck`/`waiting` hit Acme-linked; `blocked`/`delay`/`globex`/`crm` also hit the unlinked misleading doc, which the link filter excluded. Journal `ember-retrieval-repair-attempts-2026-12-11T15-58-51-133Z.jsonl` has 4 pre-dispatch lines. Extraction not rerun this task (already validated in the review; `--ask-only` conserved the attempt budget).

## Deviations

- None from the brief. Offline suite is the in-memory all-term harness, explicitly NOT Postgres; cloud SSH was not retried and no Postgres claim is made.

## Files changed

- `apps/server/src/ask/v2/pipeline.ts` — decomposed + per-project-name FTS queries, per-project buckets (product fix).
- `apps/server/src/ask/v2/multi-project.test.ts` — 3 regression tests + `searchQueries` parameter on the stub.
- `docs/benchmarks/v2/ember-smoke.ts` — timestamped artifact/journal, pre-dispatch journaling (existing pattern kept), plan/FTS diagnostics, cap 6.
- `docs/benchmarks/v2/ember-retrieval-repair-2026-12-11T15-58-51-133Z.json`, `docs/benchmarks/v2/ember-retrieval-repair-attempts-2026-12-11T15-58-51-133Z.jsonl` — new retained live artifacts.
- `docs/reports/v2/PHASE_2-EMBER-RETRIEVAL-REPAIR.md` (this report), `docs/v2/START_HERE.md` checkpoint bullet.

Files changed outside "Owns": none. Prior review artifacts, historical Spark ledgers, and unrelated untracked files preserved untouched.

## Requests

- Owner/lead: restore cloud SSH publickey access so the corrected Postgres replay can run once; until then Postgres parity for this fix is unverified (the all-term harness models `plainto_tsquery`, it is not Postgres).

## How to verify

- `pnpm --filter @office/server exec vitest run src/ask/v2/` (68 passed, 5 Postgres skipped)
- `pnpm --filter @office/server typecheck`
- `pnpm --filter @office/server exec eslint src/ask/v2/pipeline.ts src/ask/v2/multi-project.test.ts` and `pnpm exec eslint docs/benchmarks/v2/ember-smoke.ts`
- Offline runner: `node ./apps/server/node_modules/tsx/dist/cli.mjs docs/benchmarks/v2/ember-smoke.ts` (no calls)
- Live (bounded, already spent 4/6 this task — do not rerun without a fresh budget): artifact above, `overallPass=true`.

## Open questions

- None for this slice. G2/vector gates and corrected Postgres replay remain open; this slice does not close them.

Next: stop at delivery (per brief). Next task ID: none assigned; await lead/owner direction (independent review of this commit; SSH restoration for the zero-call Postgres replay).
