# Ask V2 model-backed slice — 3bd8abf re-review addressed — 2026-12-02

Work package / gate: AI focus slice (supersedes strict phase ordering; gates still open)
Status: passed for integrated review. The two retractable probes ("has 99 tasks"; "is done") are rejected at the schema/verifier level, plans execute, and the challenge battery is 16/16. Gates remain open; no Phase 3 or deployment.

## What changed

- **Typed assertions replace prose adoption** (`ask/v2/assertions.ts`, `llm/{types,meta,fixture}.ts`): the model selects facts from a strict discriminated union — `date`, `count`, `owner`, `approvedChange`, `statement` — each binding subject/predicate/value/negation/evidence IDs. Unknown kinds (anything like "done") never validate; invalid shapes are rejected outright. `MetaLlm.answerV2` returns `{assertions}` (checked against the plain-JSON schema via `ASSERTIONS_JSON_SCHEMA`); `FixtureLlm.answerV2` returns empty. The shared `AskV2Response` contract is unchanged; assertions are adapted to `EvidenceClaim` internally.
- **Verification before rendering** (`ground.ts` `verifyRelational`): subject must exist in request-scoped facts, date equality is negation-aware, before/after order must match the linked approved audit, owners and open-task counts must equal live records, pending/rejected authority respected, meeting statements must be project-linked with verbatim excerpts. Model claims adopt only when EVERY assertion passes (IDs + facts + rendered claims re-validate); otherwise the verified independent answer stands — the reviewer's fallback is kept and extended.
- **Executed plans** (`ask/v2/plan.ts`): validated `AskPlan` maps to real work — intents union with deterministic coverage, the model interval is adopted only when deterministic resolution found none, and entity hints are dropped (resolution always stays deterministic/claims-scoped). Claim sections execute only when their operation is active; `plan.limit` caps the rendered result budget. The plan can widen what gets answered; it can never choose entities.

## Evidence

- Reviewer's failing variants now reject end-to-end: "has 99 tasks" → count verification fails (actual 3); "is done" → fails the discriminated schema. The earlier negated-date and reversed/invented-count cases reject by relational verification. All under the top-of-file regression plus pipeline tests (11/11).
- Challenge battery (`eval/v2challenges.ts`, separately labelled, injected models only — NOT held-out): **16/16 pass** (negation, reversed dates, invented counts incl. unqualified "99 tasks", negated counts, wrong owner, swapped count value, pending-as-approved, unrelated meeting, plan comparison, plan multi-intent, plan paraphrase, multi-turn follow-up, valid accepted paraphrase, no excessive refusal, validated count paraphrase).
- Frozen corpus unchanged: dev 70/80, held-out 34/40 supported; citation integrity 120/120. The new gates did not regress fixture correctness.
- Real Postgres (sandbox): HTTP freshness/history/provenance/clarification 4/4; targeted suites 79 passed (13 files).
- Browser (Chromium sandbox): `e2e/ask-v2.spec.ts` 1/1; original `e2e/demo.spec.ts` 1/1.
- Full server suite (sandbox): **66 files, 415 passed**, 12 skipped. Typecheck/lint clean.

## Limitations

- Injected model behavior only — no live-model quality measurement (no authorised spend).
- The assertion grammar is a bounded structured subset (dates/owners/counts/before-after/linking) — free-form semantics remain unsupported by design.
- No embeddings; retrieval is structured SQL + FTS.
- History truth bounded by recorded linked audits; follow-up context process-local.

## Files changed

`apps/server/src/ask/v2/{resolve,ground,pipeline}.ts`, `apps/server/src/ask/v2/{plan,assertions}.ts`, `apps/server/src/llm/{types,meta,fixture}.ts`, `apps/server/src/eval/v2challenges{,.test}.ts`, `apps/server/src/eval/v2run.ts`, `apps/server/src/ask/v2/pipeline.test.ts`, this report, `docs/v2/START_HERE.md`. No shared-contract changes; frozen corpus and scorer untouched.

## Verify

```
pnpm --filter @office/server exec vitest run src/ask/v2 src/eval/v2challenges.test.ts src/eval/v2run.test.ts src/http/askV2.test.ts --maxWorkers=2
pnpm --filter @office/server typecheck && pnpm --filter @office/server lint
pnpm test:e2e -- ask-v2.spec.ts
pnpm test:e2e -- demo.spec.ts
```
