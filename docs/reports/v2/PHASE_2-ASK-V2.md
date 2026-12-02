# Ask V2 assertion flow corrections — 1a1bd76 review addressed — 2026-12-03

Work package / gate: AI focus slice (supersedes strict phase ordering; gates still open)
Status: passed for integrated review. Runner situation unchanged; assertion corrections complete and browser-verified. No Phase 3 or deployment.

## What changed

- **Subject/evidence binding** (`ask/v2/assertions.ts`, `pipeline.ts`): `verifyAssertion` now requires, per kind, that the assertion subject be the actual record — date/count/owner bind to their milestone/project/task, and `approvedChange` requires the change's audited `targetMilestoneId` to equal the claimed subject. Citation checks verify both identity and equality of supplied revisions against this request's retrieved evidence (`validateClaims` enforces revision equality for all claims now).
- **Strict Zod runtime + provider schema** (`packages/shared/src/api/v2/assertions.ts`, new): one strict discriminated union for all five kinds — parsed with the shared zod copy at runtime and mirrored in the provider hint (`ASSERTIONS_JSON_SCHEMA` with variant-specific subject kinds, numeric counts, change ids, negation, required fields). The server's hand parser now delegates entirely to the shared schema; no wire-contract change beyond additive export.
- **Completeness preservation** (`pipeline.ts`): model assertions are adopted only when they cover every read project in a comparison/multi-entity answer; otherwise the verified deterministic answer stands intact (honest fallback, never a silent one-sided comparison). Multi-intent scope is preserved the same way.
- **Executed plans** (`pipeline.ts`, `plan.ts`): `AskPlan` maps to real retrieval (intents union, operations gating claim sections, plan interval adoption when deterministic resolution finds none, `plan.limit` caps the rendered result budget). Entity hints stay dropped — resolution always stays deterministic/claims-scoped.

## Evidence

- Reviewer rerun of their probe still passes (6/6 cases); injected-model adoption/rejection extends to:
  - positive adoption for date/count/owner/approvedChange/statement proved by `assertion-output.test.ts` (3 cases show the model claims won over fallback with matching citations);
  - wrong subject, stale revision (revision 99 vs collected), unrelated citation, incomplete comparison → deterministic answer preserved literally (same answer+claims), so nothing unsupported reached the UI;
  - challenge battery 16/16, including the relabeled N-in-comparison and statement cases.
- Frozen corpus unchanged: dev 70/80, held-out 34/40 supported; citation integrity 120/120; abstention 15 ≥ 12; clarification 6/6.
- Real Postgres HTTP (sandbox): freshness/history/provenance/clarification 4/4; targeted suites 60 passed (7 files); local suites 34 passed.
- Browser (Chromium sandbox): `e2e/ask-v2.spec.ts` 1/1 (1.3 m). Demo evidence unchanged (browser passes reported earlier this state).
- Full server suite (sandbox): **67 files, 419 passed**, 12 skipped. Shared package typecheck/tests 31 passed; server typecheck/lint clean.

## Limitations

- Injected model behavior only — no live-model quality measurement (no authorised spend).
- Assertion grammar remains a bounded structured subset (dates/owners/counts/before-after/linking) — free-form semantics remain unsupported by design.
- No embeddings; retrieval is structured SQL + FTS.
- History truth bounded by recorded linked audits; follow-up context process-local; snapshots/initial capture still incomplete.

## Files changed

`apps/server/src/ask/v2/{resolve,ground,pipeline}.ts`, `apps/server/src/ask/v2/{assertions,plan,assertion-output.test,pipeline.test}.ts`, `apps/server/src/llm/{types,meta,fixture}.ts`, `apps/server/src/eval/{v2challenges{,.test},v2run}.ts`, `packages/shared/src/api/v2/assertions.ts`, `packages/shared/src/api/v2/index.ts`, `apps/web/...` unchanged in this pass, `scripts/e2e.mjs` + `playwright.config.ts` unchanged, this report, `docs/v2/START_HERE.md`. Frozen corpus/scorer untouched.

## Verify

```
pnpm --filter @office/server exec vitest run src/ask/v2/assertion-output.test.ts src/ask/v2/pipeline.test.ts src/eval/v2challenges.test.ts --maxWorkers=2
pnpm --filter @office/server exec vitest run src/http/askV2.test.ts --maxWorkers=2
pnpm --filter @office/server typecheck && pnpm --filter @office/server lint
pnpm test:e2e -- ask-v2.spec.ts
```
