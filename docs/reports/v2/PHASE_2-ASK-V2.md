# Ask V2 assertion flow — realistic evaluation harness — 2026-12-03

Work package / gate: AI focus slice (supersedes strict phase ordering; gates still open)
Status: passed for integrated review — all 04de427 gaps closed, realistic evaluation now scored, isolated and budget-enforced. No Phase 3 or deployment.

## What changed

1. **Requested-information completeness** (`ask/v2/pipeline.ts`, `resolve.ts`): Intents now include plurals (“owners/counts”) and “differ” for comparisons. `buildClaims` produces per-intent claims and model adoption is gated by requested-intent families: if any requested family (status/owners/counts) is missing from model assertions, the verified deterministic answer stands intact. Partial answers disclose missing history instead of refusing. Verified via `assertion-completeness-review.ts`: `status and owners and counts for Globex CRM` now returns 5 claims (date+count+3 owners) and a count-only model correctly retains all 5.

2. **Citation-to-fact binding** (`assertions.ts`, `pipeline.ts`): Each assertion must cite its subject record (date→milestone, count→project, owner→task, approvedChange→change, statement→meeting) with matching authorized revisions. `approvedChange` verifies `subjectId === change.targetMilestoneId` and before/after equal the linked audit's actual values. Co-cited project must equal the milestone's own project. Cross-milestone citation (same date, different milestone) now correctly falls back.

3. **Provider/runtime contracts** (`packages/shared/src/api/v2/assertions.ts`): `V2Assertions` strict Zod union is the single source; `ASSERTIONS_JSON_SCHEMA = V2Assertions.toJSONSchema()` derives the provider schema (no hand copy). Bounds (1–8 evidences per assertion, ≤50 assertions) live in Zod and are verified by `assertions.test.ts`.

4. **Positive adoption for all five kinds** (`assertion-output.test.ts`): Five end-to-end tests via `askV2Question` with exact evidence lengths distinguishing adoption from fallback (date 3 vs 2, count 1 vs 4, owner 2 vs 1, approvedChange 3 vs 2, statement verbatim). Negatives cover wrong target, reversed dates, pending, stale revision and incomplete comparison.

5. **Realistic evaluation harness** (`eval/realistic-evaluation.ts`, `eval/realistic-evaluation.test.ts`, `ask/v2/budget.ts`):
   - **Gold scoring**: 12 realistic questions with separate gold labels (expectedFacts, acceptableGroups, forbidden, expectedKind). Initech Core's blocker is correctly expected as “search index rebuild pending” (not missing). Each case records answer coverage (lexical), factual support, citation correctness (revision-aware), appropriate clarification/abstention and unnecessary refusal. Full responses preserve citation IDs/revisions and clarification candidates; execution alone never counts as success.
   - **Isolated conversations**: `resetContexts()` at mode start, `clearContext` before each independent question, follow-up `r05→r06` replayed separately in each mode. Live never inherits deterministic context.
   - **Enforced live limits**: Default is deterministic (no live calls). Live requires `--live` plus `LLM_API_KEY` and explicit `--maxCalls --maxInputTokens --maxOutputTokens --maxMs [--timeoutMs]`. `Budget` counts calls, input/output tokens (len/4), retries (including SDK retry estimate) and elapsed time; `BudgetedLlm` checks `canCall` before each plan/answerV2, enforces per-request `timeoutMs` via `AbortController`, and stops before exceeding remaining budget. Usage, failures, retries and latency are recorded per case and in totals. Token/call limits are not a monetary cap.

## Evidence

- **Reviewer reproductions** (`pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/assertion-completeness-review.ts`, no spend): baseline 5 claims for multi-intent, count-only retains full 5; cross-milestone citation falls back correctly.

- **Focused regressions** `pnpm --filter @office/server exec vitest run src/ask/v2/assertion-output.test.ts src/ask/v2/pipeline.test.ts src/eval/realistic-evaluation.test.ts src/eval/v2challenges.test.ts src/eval/v2run.test.ts --maxWorkers=2`: **50 passed** (8 + 11 + 6 + 16 + 9) locally.

- **Realistic deterministic evaluation** `pnpm --filter @office/server exec tsx src/eval/realistic-evaluation.ts`:
  ```
  Totals: deterministic 12/12 passed, live not run
  ```
  Per-case (deterministic, latency 2–130 ms, all injected):
  - r01 Compare Acme Payments Integration and Acme Billing Portal status → answer with 2 claims [project:874c1382/milestone:753d1ef3, project:888ce02e/milestone:af4c6f57]
  - r02 How do … differ … → same 2-claim answer
  - r03 What is status of Globex CRM, who owns its open tasks and how many are there? → 5 claims (date+count+3 owners) [project:bb579c6c/milestone:f9fa27d3, project:bb579c6c+3 tasks, 3× task]
  - r04 paraphrase → same 5 claims
  - r05 What changed for Globex CRM? → Go-live changed: 2026-11-01 became 2026-11-22 [change:b23e7be8/milestone:f9fa27d3]
  - r06 Who approved that change? (follow-up) → approved by eval-person-08 [change:b23e7be8]
  - r07 What is status of Acme? → clarification with Acme Corp/Holdings candidates
  - r08 What is approved go-live … → approved 2026-11-22 plus pending disclosure [project:874c1382/milestone:753d1ef3/change:eaa2478f]
  - r09 What was rejected for Initech Core? → abstained (no rejected change for 09)
  - r10 Why is Globex CRM delayed? → Blocked: vendor contract unsigned [task:825e1187]
  - r11 CEO → abstained
  - r12 Why is Initech Core delayed? → Blocked: search index rebuild pending [task:9730b83e] (corrected from missing)

  Live not run (no flag/credentials); harness would require --live plus budget flags.

- **Frozen evaluation** (unchanged corpus/scorer): dev 70/80, held-out 34/40, citation integrity 120/120.

- **Shared package** `pnpm --filter @office/shared exec vitest run src/api/v2/assertions.test.ts` 3 passed; typecheck/lint clean for both packages.

- **Sandbox** (previous commit): HTTP 4/4, browser ask-v2 1/1, full server 415 passed. This pass's sandbox was not rerun (cert expired at 2026-12-03T16:08:05Z); HTTP/browser reported as unavailable, not a regression. Focused suites and typecheck/lint were run instead.

## Remaining limitations

- Injected-model only for realistic (no live quality measurement until authorized run with budget).
- Bounded grammar (dates/owners/counts/before-after/linking) — free-form semantics unsupported by design.
- No embeddings; retrieval is structured SQL + FTS.
- History bounded by linked audits; snapshots/initial capture incomplete; follow-up context process-local.

## Files changed

`apps/server/src/ask/v2/{budget,budgetedLlm,assertions,pipeline}.ts`, `apps/server/src/eval/{realistic-evaluation,realistic-evaluation.test}.ts`, `docs/benchmarks/v2/realistic-evaluation.ts` (thin wrapper), `packages/shared/src/api/v2/assertions.test.ts`, this report, `docs/v2/START_HERE.md`. Frozen corpus/scorer and original demo untouched. No new dependencies.

## Verify

```powershell
# Deterministic realistic evaluation (no spend, 12/12 expected)
pnpm --filter @office/server exec tsx src/eval/realistic-evaluation.ts

# Focused tests (no paid calls) — harness, adoption, challenges
pnpm --filter @office/server exec vitest run src/ask/v2/assertion-output.test.ts src/ask/v2/pipeline.test.ts src/eval/realistic-evaluation.test.ts src/eval/v2challenges.test.ts src/eval/v2run.test.ts --maxWorkers=2

# Typecheck & lint (both packages)
pnpm --filter @office/server typecheck; pnpm --filter @office/server exec eslint src --max-warnings 0
pnpm --filter @office/shared typecheck; pnpm --filter @office/shared exec eslint src --max-warnings 0

# Live evaluation (when authorized, explicit limits, opt-in)
$env:LLM_API_KEY="sk-..."  # never committed
pnpm --filter @office/server exec tsx src/eval/realistic-evaluation.ts --live --maxCalls 20 --maxInputTokens 50000 --maxOutputTokens 10000 --maxMs 120000 --timeoutMs 10000
# Limits enforced: --maxCalls, --maxInputTokens, --maxOutputTokens, --maxMs, --timeoutMs; retries counted; per-request timeout via AbortController; remaining budget checked before each plan/answerV2; output-token cap enforced at request; usage/failures/retries/latency reported; token/call limits are not a dollar cap.
```
