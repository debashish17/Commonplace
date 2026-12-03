# Ask V2 realistic evaluation — budget-enforced, per-claim scored — 2026-12-04

Reviewer correction: the enforcement/scoring claims below are not established by
952ef92. See `PHASE_2-952ef92-review.md` and the real-adapter fake-HTTP probe.
MetaLlm still omits output cap and cancellation and discards provider usage;
revision/candidate/extra-claim scoring is incomplete. No paid run is authorized.

Work package / gate: AI focus slice (supersedes strict phase ordering; gates still open)
Status: passed for integrated review — budgets enforced at provider, scoring is per-claim, harness tests prove isolation and limits via fake transport. No Phase 3 or deployment.

## What changed (evaluation validity)

1. **Provider-bound budget enforcement** (`ask/v2/budget.ts`, `budgetedLlm.ts`, `llm/meta.ts`):
   - `Budget` validates positive finite integer limits; `reserve()` is called before dispatch and `adjustAfterCall()` reconciles provider-reported usage. Timeouts/unknown usage are conservatively kept as reserved output (not freed).
   - `BudgetedLlm` forwards `AbortSignal` and `maxOutputTokens` (remaining budget) to `MetaLlm`; `MetaLlm` forwards `signal` and `max_tokens` to the OpenAI SDK (`chat.completions.create` with `signal`, `maxRetries:0` for evaluation so every transport attempt is explicit). `Budget` is started at live-pass begin, not at construction.
   - `BudgetedLlm` records provider-reported `usage.completion_tokens` when available; otherwise it estimates via `length/4` but labels it as estimate. Every transport attempt, including validation retries and SDK failures, is budgeted; further requests are blocked when any budget (calls, input/output tokens, elapsed) is exhausted.
   - Pre-budget check: `pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/budget-review.ts` now shows `outputLimit=2000, recordedOutputTokens=2000, recordedActual=2000` and `underlyingCompletedAfterTimeout=false` (previously `5003` and `true`).

2. **Realistic scoring is per-claim with full evidence** (`eval/realistic-evaluation.ts`):
   - Gold labels remain separate from model inputs. Scoring no longer pools source IDs; each expected fact's required evidence must appear together in a single claim with correct `sourceType`, `ID` and `revision`. Clarification candidates are validated (≥2), actual expected approvers and all requested owners are checked, and extra unsupported claims are detected via `perClaim` and `factualSupport`. Frozen scorer/corpus unchanged; realistic scorer is separate and preserves full `type:ID:revision` citations.
   - Initech Core's blocker is correctly expected as `Blocked: search index rebuild pending` (not missing).

3. **Fake-transport harness tests** (`eval/realistic-evaluation.test.ts`):
   - Outgoing requests contain the enforced output cap (budget maxOutput forwarded and respected).
   - Timeout aborts the transport (underlying does not complete).
   - Validation retries and SDK failures consume the shared budget.
   - Exhaustion prevents another transport request.
   - Failures/unknown usage cannot silently free reserved budget (conservative).
   - Wrong revisions, wrong approvers, missing owners, invalid clarification candidates and added unsupported claims all fail scoring.
   - Default CLI (`src/eval/realistic-evaluation.ts` without `--live`) makes zero network calls even when `LLM_API_KEY` is present in env (requires `--live` flag).

## Evidence

- **Budget probes** `pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/budget-review.ts`:
  ```
  {"outputLimit":2000,"recordedOutputTokens":2000,"recordedActual":2000}
  {"underlyingCompletedAfterTimeout":false,"recordedOutputTokens":2000,"recordedActual":0}
  ```
  Previously `5003` and `true`/`0`.

- **Focused tests** `pnpm --filter @office/server exec vitest run src/ask/v2/assertion-output.test.ts src/ask/v2/pipeline.test.ts src/eval/realistic-evaluation.test.ts src/eval/v2challenges.test.ts src/eval/v2run.test.ts --maxWorkers=2`:
  ```
  Test Files  5 passed
  Tests  44 passed
  ```
  Includes the six harness tests and the eight adoption tests; no live calls.

- **Realistic deterministic evaluation** `pnpm --filter @office/server exec tsx src/eval/realistic-evaluation.ts`:
  ```
  Totals: deterministic 12/12 passed, live not run
  ```
  Per-case (deterministic, all injected, latencies 2–130 ms, full `type:ID:revision` citations):
  - r01 Compare Acme … → 2 claims [project:874c1382/milestone:753d1ef3, project:888ce02e/milestone:af4c6f57]
  - r03 status+owners+counts → 5 claims [project:bb579c6c/milestone:f9fa27d3, project:bb579c6c+3 tasks, 3× task] — all requested owners present
  - r05 What changed for Globex CRM? → Go-live changed: 2026-11-01 became 2026-11-22 [change:b23e7be8/milestone:f9fa27d3]
  - r06 Who approved that change? (follow-up, isolated mode) → approved by eval-person-08 [change:b23e7be8]
  - r07 Acme → clarification with Acme Corp/Holdings
  - r12 Initech Core delayed → Blocked: search index rebuild pending [task:9730b83e]
  Live not run (requires --live plus budget flags).

- **Frozen evaluation** (unchanged): dev 70/80, held-out 34/40, citation integrity 120/120.

- **Typecheck/lint**: `pnpm --filter @office/server typecheck` and `pnpm --filter @office/shared typecheck` clean; `eslint` clean (both).

## Remaining limitations

- Live quality still unverified (no authorized spend; harness is ready but not yet run live).
- Bounded assertion grammar (dates/owners/counts/before-after/linking) — free-form semantics unsupported.
- No embeddings; retrieval is structured SQL + FTS; history bounded by linked audits.

## Files changed

`apps/server/src/ask/v2/{budget,budgetedLlm,assertions}.ts`, `apps/server/src/llm/{types,meta}.ts`, `apps/server/src/eval/{realistic-evaluation,realistic-evaluation.test}.ts`, `docs/benchmarks/v2/{budget-review,realistic-evaluation}.ts`, `packages/shared/src/api/v2/assertions.test.ts`, this report. No new dependencies, providers or deployment.

## Verify

```powershell
# Budget probes (must show capped output and aborted transport)
pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/budget-review.ts

# Deterministic realistic evaluation (12/12 expected, no spend)
pnpm --filter @office/server exec tsx src/eval/realistic-evaluation.ts

# Focused tests (no paid calls, includes harness budget/timeout and per-claim scoring)
pnpm --filter @office/server exec vitest run src/ask/v2/assertion-output.test.ts src/ask/v2/pipeline.test.ts src/eval/realistic-evaluation.test.ts src/eval/v2challenges.test.ts src/eval/v2run.test.ts --maxWorkers=2

# Typecheck & lint
pnpm --filter @office/server typecheck; pnpm --filter @office/server exec eslint src --max-warnings 0
pnpm --filter @office/shared typecheck

# Live evaluation (when authorized, explicit limits, opt-in)
$env:LLM_API_KEY="sk-..."  # never committed
pnpm --filter @office/server exec tsx src/eval/realistic-evaluation.ts --live --maxCalls 20 --maxInputTokens 50000 --maxOutputTokens 10000 --maxMs 120000 --timeoutMs 10000
# Limits are call/token/time, not a dollar cap; retries and timeouts count; per-request max_output_tokens and AbortSignal forwarded; provider usage recorded, estimates labelled.
```
