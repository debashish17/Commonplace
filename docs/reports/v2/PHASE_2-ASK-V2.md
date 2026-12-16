# Ask V2 realistic evaluation — strict scorer and truthful budget — 2026-12-04

Work package / gate: AI focus slice (supersedes strict phase ordering; gates still open)
Status: passed — strict per-claim scorer exported and directly tested, budget reporting separates reserved/estimated from provider-reported actual. No paid calls, no new dependencies, no deployment, frozen scorer/corpus unchanged.

## What changed

1. **Actual realistic scorer `scoreOne` exported without CLI side effect** (`eval/realistic-evaluation.ts`):
   - `scoreOne` and `isPass` are now exported; CLI guarded by `process.argv[1]?.endsWith("realistic-evaluation.ts")` so `import { scoreOne }` does not trigger `main()`.
   - Complete fact validation: each `expectedFacts[i]` must appear as a whole normalized phrase (`" ${normFact} "` in `" ${normClaim} "`) in a single claim, and every literal (`eval-…` or `YYYY-MM-DD`) must appear verbatim.
   - Correct approver: `approved by eval-person-08` is required exactly, not generic `approved by`.
   - Every requested owner: `r03`/`r04` require all 5 facts (milestone, count, 3 owners); missing any owner fails.
   - Citation `sourceType/ID/revision` equality via corpus lookup: milestone/task/project/account/meeting → `revision 1`; change → `revision 2` (approved/pending) or `1` (rejected); mismatch fails.
   - Fact-to-evidence relationship: `factEvidence[i]` ids must be co-located in the *same* claim that contains the fact phrase with correct type/revision.
   - Exact allowed clarification candidates: `r07` expected set is derived deterministically via `resolveEntities` for the workspace/question; `candidates.length >=2` alone fails, wrong ids fail.
   - Unsupported additional claims are rejected: any claim whose normalized text does not contain any expected fact as substring, or that invents a date not in expected facts or contains a forbidden phrase, fails `perClaim`.
   - First-word matching, candidate-count-only checks and `void extra` discarded calculations removed.
   - Tests exercise this scorer directly with deliberate failures for each requirement.

2. **Budget reporting truthful** (`ask/v2/budget.ts`, `budgetedLlm.ts`, `llm/meta.ts`):
   - `Budget` now keeps `estimatedInputTokens`/`estimatedOutputTokens` and `actualInputTokens`/`actualOutputTokens` separate from `inputTokens`/`outputTokens` (reserved totals). `reserve()` adds to reserved + estimated; `adjustAfterCall` and `adjustInputAfterCall` only adjust when provider-reported usage is available.
   - Timeouts or missing `usage` retain reservations (conservative) but do **not** increase `actual*`. Previously aborted probe inflated `actualOutputTokens` to `2000`; now it stays `0`.
   - Successful responses without `usage` likewise retain reservations without inflating `actual`.
   - `BudgetedLlm` input accounting now uses final request prompts and schemas (system prompt + user prompt + `AskPlan`/`ASSERTIONS_JSON_SCHEMA` JSON, `len/4` estimates) rather than placeholder strings. Provider-reported `prompt_tokens`/`completion_tokens` via `MetaLlm.lastUsage` are preferred when available.
   - `MetaLlm.complete` forwards `max_tokens` (remaining budget capped at `2000`) and `AbortSignal` to `chat.completions.create` (with `maxRetries:0` for evaluation).
   - Budget log now prints `Budget limits…` with disclosure: *Input tokens are estimated length/4 over final prompts+schema; provider-reported prompt_tokens are preferred; the cap is best-effort, not a hard provider-token guarantee.* Usage line prints `reserved/estimated` vs `actual provider-reported`.
   - `budget-review.ts` and `provider-budget-review.ts` updated to log `actualInputTokens`, `estimatedOutputTokens`, `reservedOutputTokens` separately.

## Evidence

- **Budget probes (truthful, no inflation)**:
  - `budget-review.ts`: `{"outputLimit":2000,"recordedOutputTokens":2000,"recordedActual":2000,…}` (provider-reported success) and `{"underlyingCompletedAfterTimeout":false,"recordedOutputTokens":2000,"recordedActual":0,"reservedOutputTokens":2000,"estimatedOutputTokens":2000}` (abort retains reserved, actual `0`; previously `actual 2000`/`true`/`5003`).
  - `provider-budget-review.ts`: `{"requestCap":2000,"providerAborted":true,"providerCompletedAfterTimeout":false,"actualOutputTokens":0,"actualInputTokens":0,"reservedOutputTokens":2000,"estimatedOutputTokens":2000}` (previously `actual 2000`).

- **Focused tests (no paid calls, harness via fake HTTP through real adapter)** `corepack pnpm --filter @office/server exec vitest run src/eval/realistic-evaluation.test.ts --reporter=verbose`:
  ```
  Tests 14 passed (7 scorer, 7 harness)
  - requires complete fact phrases, not first-word matching
  - validates citation sourceType/ID/revision equality
  - validates fact-to-evidence relationship co-location
  - validates correct approver, not generic approved-by
  - requires every requested owner
  - validates exact clarification candidates, not count-only
  - rejects unsupported additional claims
  - deterministic and live modes cannot share follow-up context
  - outgoing requests contain enforced output cap via real MetaLlm fetch
  - timeout aborts transport and does not increase actual usage
  - successful response without provider usage retains reservations and does not inflate actual
  - provider-reported input and output usage are recorded separately from estimates
  - limits stop further calls via real adapter
  - default execution makes no live calls
  ```
  `src/ask/v2/assertion-output.test.ts 8 passed`, `src/ask/v2/pipeline.test.ts 11 passed`, `src/eval/v2challenges.test.ts 16 passed` (total 49 with harness).

- **Realistic deterministic evaluation** `corepack pnpm --filter @office/server exec tsx src/eval/realistic-evaluation.ts`:
  ```
  Totals: deterministic 12/12 passed, live not run
  ```
  All 12 survive strict per-claim checks with full `type:ID:revision` citations; e.g. `r05`/`r06` require `change:…:2` (approved), `r03`/`r04` require all 3 owners, `r07` clarification requires exact `resolveEntities` set, `r08` requires both `milestone:…:1` and `change:…:2` co-located, `r12` blocked `search index rebuild pending`.

- **Frozen corpus (unchanged)**: dev `70/80`, held-out `34/40`, citation integrity `120/120`.

- **Typecheck/lint**: `corepack pnpm --filter @office/server exec tsc --noEmit` and `corepack pnpm --filter @office/server exec eslint src --max-warnings 0` clean; shared typecheck clean. No CLI side effect on import.

## Remaining limitations (not weakened to obtain 12/12)

- Live quality unverified (no authorized spend; harness ready but not run live).
- Input-token cap is best-effort estimate (`length/4` over final prompts+schema); provider-reported `prompt_tokens` preferred but not guaranteed to be exact before call — disclosed in logs, not claimed as hard provider cap.
- Bounded assertion grammar (dates/owners/counts/before-after/linking) — free-form semantics unsupported.
- No embeddings; retrieval is structured SQL + FTS; history bounded by linked audits.
- Deterministic 12/12 reflects strict but bundled multi-fact claims (e.g., `r08` approved + pending in one claim) are accepted because each fact's evidence is co-located; a split with wrong co-location would fail.

## Files changed

`apps/server/src/ask/v2/{budget,budgetedLlm}.ts`, `apps/server/src/eval/{realistic-evaluation,realistic-evaluation.test}.ts`, `docs/benchmarks/v2/{budget-review,provider-budget-review}.ts`, this report. `apps/server/src/llm/meta.ts` and `packages/shared` unchanged beyond prior accepted transport. No new dependencies, providers or deployment.

## Verify

```powershell
corepack pnpm --filter @office/server exec tsx src/eval/realistic-evaluation.ts
corepack pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/budget-review.ts
corepack pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/provider-budget-review.ts
corepack pnpm --filter @office/server exec vitest run src/eval/realistic-evaluation.test.ts src/ask/v2/assertion-output.test.ts src/ask/v2/pipeline.test.ts src/eval/v2challenges.test.ts --reporter=verbose
corepack pnpm --filter @office/server exec tsc --noEmit -p tsconfig.json
corepack pnpm --filter @office/server exec eslint src --max-warnings 0
# Live (when authorized, explicit limits, opt-in; limits are call/token/time, not dollar; retries/timeouts count; max_tokens and AbortSignal forwarded)
$env:LLM_API_KEY="sk-..."  # never committed
corepack pnpm --filter @office/server exec tsx src/eval/realistic-evaluation.ts --live --maxCalls 20 --maxInputTokens 50000 --maxOutputTokens 10000 --maxMs 120000 --timeoutMs 10000
```
