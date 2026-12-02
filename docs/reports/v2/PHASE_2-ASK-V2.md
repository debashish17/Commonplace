# Ask V2 model-backed slice — c8b677a re-review addressed — 2026-12-02

Work package / gate: AI focus slice (supersedes strict phase ordering; gates still open)
Status: passed for integrated review — plans execute, claims are relationally validated, challenge battery green. Gates remain open; no Phase 3 or deployment.

## What changed

- **Executed bounded plans** (`ask/v2/plan.ts`): model `AskPlan` (Zod, retry-once) unions its intents with the deterministic ones and is actually executed (operations, interval, limits bounded at 50 evidence). Entity IDs from the plan are re-resolved claims-scoped — the model never supplies workspace/entities. Bad plans are ignored, never trusted.
- **Relational claim validation** (`ground.ts` `verifyRelational` over typed facts): negation-aware date equality, before/after order against the linked approved audit, exact live owner and open-task counts, pending-vs-approved authority (pending dates never present as approved), and project-linked meeting statements. Unsupported factual atoms fail closed.
- **Model adoption gate**: model claims adopt only when every claim is lexically AND relationally verified AND every answer sentence verifies against its cited evidence; otherwise the independently composed grounded answer stands (the reviewer's verified-answer fallback is kept, extended from whitespace-only to verified paraphrases).

## Evidence

- Reviewer probes (`ask-product-review.ts`) still all pass; the re-review's two injected probes now reject: "Go-live is not 2026-11-22" (negation grammar) and "has 99 open tasks" (count equality), each falling back to the verified answer — covered by the top-of-file regression `keeps verified answers when model wording negates a date or invents a count`.
- New separately labelled challenge battery (`eval/v2challenges.ts`, 12 cases, injected models; NOT the frozen corpus): negation, reversed dates, invented counts, pending-as-approved, unrelated-meeting statement, plan-driven comparison, plan multi-intent, plan paraphrase, multi-turn owner follow-up, valid paraphrase acceptance, no excessive refusal, validated count paraphrase. **12/12 pass.** No claim of live-model quality.
- Frozen corpus unchanged (numbers recomputed): dev 70/80, held-out 34/40 supported; citation integrity 120/120; abstention 15 ≥ 12 expected; clarification 6/6.
- Real Postgres (sandbox): HTTP freshness/history/provenance/clarification 4/4; targeted suites 79 passed (14 files).
- Browser (Chromium sandbox): `e2e/ask-v2.spec.ts` 1/1 (1.4 m); original `e2e/demo.spec.ts` 1/1.
- **The challenge battery includes the previously failing patterns** (pending-vs-approved, negation, reversed dates, invented counts, unrelated meeting), as new pipeline tests: 23/23 pass locally.
- Full server suite (sandbox): **66 files, 411 passed**, 12 skipped. Typecheck/lint clean.

## Limitations

- Plan execution and claim grammars are a bounded structured subset (dates/owners/counts/before-after/authority/linking), not general semantics.
- The deterministic composer remains the primary voice; the model contributes planning and verified-paraphrase text.
- No live-provider quality measurement (no authorised spend); no embeddings.
- History truth remains bounded by recorded linked audits; follow-up context is process-local.

## Files changed

`apps/server/src/ask/v2/{resolve,ground,pipeline}.ts`, `apps/server/src/ask/v2/plan.ts`, `apps/server/src/ask/v2/pipeline.test.ts`, `apps/server/src/eval/v2challenges{,.test}.ts`, `apps/server/src/eval/v2run.ts`, this report, `docs/v2/START_HERE.md`. Frozen corpus/scorer untouched; no shared-contract changes.

## Verify

```
pnpm --filter @office/server exec vitest run src/ask/v2 src/eval/v2challenges.test.ts src/eval/v2run.test.ts src/http/askV2.test.ts --maxWorkers=2
pnpm --filter @office/server typecheck && pnpm --filter @office/server lint
pnpm test:e2e -- ask-v2.spec.ts
pnpm test:e2e -- demo.spec.ts
```
