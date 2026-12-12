# Phase 2 Ask latency follow-up — shared request deadline + structured follow-up skip

Work package / gate: Phase 2 Ask (V2-2A/2B latency follow-up slice, `docs/v2/PHASE_2_ASK.md`)
Prerequisite commit: `555c009` on branch `codex/v2-0a-baseline`
Status: passed for this slice. No live provider calls, no other models, no ledger/env changes; the running panel demo (5173/2567) was not contacted or restarted.

## What was wrong

Dec 12 panel journal (`ember-panel-demo-attempts-2026-12-12T12-05-21-382Z.jsonl`): 4 Ember dispatches, each `AbortError` after 27.8–30.0s. That is two questions × (plan timeout + answer timeout): `V2_REQUEST_TIMEOUT_MS` (30s) existed in shared contracts but nothing enforced it, so planning and `answerV2` could each burn a full adapter timeout — minute-long waits for simple structured questions, and wasted attempts against the panel cap.

## Done

- New `apps/server/src/ask/v2/deadline.ts`: one per-request deadline (default `V2_REQUEST_TIMEOUT_MS` = 30s; injectable `requestTimeoutMs` on `AskV2Input` for tests/eval only, no env plumbing) shared across planning and answer stages.
- `pipeline.ts`: both model stages now receive the stage `AbortSignal` and are raced against it (a client ignoring the signal still cannot stall past the deadline). The retry-once-on-invalid-output rule is unchanged but the retry must fit inside the same stage deadline — no second dispatch after expiry. A stage that times out marks the model unavailable for the rest of the request, so the answer stage is not dispatched to burn another timeout; the deterministic grounded claims (already validated) are the fallback.
- Unambiguous structured follow-ups make **zero** model calls: when stored context resolves the referent to one project/account and deterministic intents cover the question (everything except `other`), both planning and `answerV2` are skipped and the grounded claims render directly (e.g. panel Q2 "Who owns that blocked task?" keeps the `555c009` blocked-only owner scope). The deterministic approve-provenance follow-up likewise no longer dispatches an answer call whose assertions could only be ignored without facts. Non-structured follow-ups ("Tell me more about it") still call the planner.
- `budgetedLlm.ts`: the budget wrapper now composes the caller's deadline signal with its own timeout (`AbortSignal.any`), so a pipeline deadline aborts the provider call through eval wrappers instead of merely abandoning it.
- Retrieval/citations untouched: linked-blocker FTS (decomposed terms + per-project name terms + explicit-link gating) and exact meeting excerpt/revision/offset citations behave as before, including when planning times out (deterministic queries still retrieve) — covered by new tests.

## Evidence

- Pre-fix (new tests only): 5 failed — hanging plan/answer tests timed out at 5s, structured follow-up dispatched plan (calls=1). Post-fix all pass.
- `pnpm --filter @office/server exec vitest run src/ask/v2/` → exit 0: **75 passed, 5 skipped** (Postgres historical: no reachable configured database — skipped, not converted to passes). Includes 6 new tests (4 in `latency.test.ts`, 2 in `multi-project.test.ts`).
- `pnpm --filter @office/server exec vitest run src/eval/realistic-evaluation.test.ts src/llm/responses.test.ts` → exit 0: 27 passed (budget/signal-forwarding regression check).
- `pnpm typecheck` → exit 0 (3 tasks successful).
- `pnpm --filter @office/server exec eslint src/ask/v2/deadline.ts src/ask/v2/pipeline.ts src/ask/v2/budgetedLlm.ts src/ask/v2/latency.test.ts src/ask/v2/multi-project.test.ts` → exit 0.
- Focused slice only (per START_HERE): full `pnpm lint`/`pnpm test`/e2e not run; full lint has pre-existing errors in untouched files (noted in START_HERE). No browser/dev server run — the running demo was left alone per assignment.

## Deviations

- None from the brief. Design note: stages are greedy against the shared deadline (planning may consume most of it; the answer stage is skipped if the budget is spent or an earlier stage timed out). Worst case model wait per question is now the single 30s request deadline instead of plan+answer timeouts back to back.

## Files changed

- `apps/server/src/ask/v2/deadline.ts` (new)
- `apps/server/src/ask/v2/pipeline.ts`
- `apps/server/src/ask/v2/budgetedLlm.ts`
- `apps/server/src/ask/v2/latency.test.ts` (new)
- `apps/server/src/ask/v2/multi-project.test.ts` (2 tests added)
- `docs/reports/v2/PHASE_2-ASK-LATENCY.md` (this report)

Files changed outside "Owns": none. No shared contract, dependency, env, ledger, or hosted setting changed; `V2_REQUEST_TIMEOUT_MS` is consumed read-only.

## Requests

- Lead: add the START_HERE checkpoint bullet for this slice at review/merge (not edited here — outside the ask/v2 ownership for this follow-up).

## How to verify

- `pnpm --filter @office/server exec vitest run src/ask/v2/latency.test.ts src/ask/v2/multi-project.test.ts`
- `pnpm --filter @office/server exec vitest run src/ask/v2/`
- `pnpm typecheck` and the scoped eslint command above. No live calls or server needed.

## Open questions

- None blocking. Unchanged open gates: corrected Postgres replay remains unverified (5 Postgres tests skipped here, no local DB), broad quality/vector and G2 gates remain open — this slice does not close G2.

Next: lead review of this commit; the panel demo can be restarted by the owner/lead later to observe the latency fix live (deliberately not done here). Next task ID: none assigned.
