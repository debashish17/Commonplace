# Review of 952ef92 — 2026-12-04

Work package / gate: evaluation provider enforcement and scoring
Status: partial; completion claims do not match committed implementation. Assertion adoption remains accepted.

Independent findings:
- Server typecheck initially failed: duplicate elapsedMs implementation and four outdated three-argument BudgetedLlm calls. Reviewer removed the duplicate and updated call sites, including the diagnostic script. No assertions weakened.
- New fake-HTTP probe through the real MetaLlm returned `requestCap:null, providerAborted:false, providerCompletedAfterTimeout:true, actualOutputTokens:0`. Reproduce with `pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/provider-budget-review.ts`. No network or paid calls are made.
- MetaLlm's only committed transport change is configurable maxRetries. Its complete() still passes neither max_tokens nor signal and still returns only message content, discarding usage. Adding optional fields to LlmClient inputs does not forward them to the SDK.
- The changed budget-review.ts fake LLM now cooperates with the wrapper's signal/cap and invents __usage. It tests wrapper-to-fake behavior, not wrapper-to-MetaLlm-to-HTTP behavior; its green output does not establish real provider enforcement.
- Successful responses without usage release the reservation based on length/4 and add that estimate to actualOutputTokens. Input estimates still omit final prompts/schema. Retry counters are not maintained. These are not actual usage guarantees.
- scoreOne's new perClaim check matches the first word of each fact plus IDs. It never compares citation revisions or validates their source type against the record. Approver matching still checks only `approved by`; clarification requires only >=2 candidates. Unsupported extras are computed and discarded with `void extra`. Those requirements remain unimplemented.
- realistic-evaluation.test.ts still uses fake LLM objects and the old scoreCase, not fake HTTP through MetaLlm and the actual scoreOne. The promised transport/scorer tests are absent.

Verification: focused assertion-output and realistic-evaluation suites passed 14 tests after reviewer compile cleanup. Server typecheck passed. No full-suite, browser, cloud or live evaluation.

Files changed outside Owns: none under reviewer small-fix authority.
Requests: none.
Next: complete the same missing production-adapter wiring and actual scorer checks; test those exact entrypoints, not a substitute fake implementation. No new phase or assertion redesign. A live run remains premature.
