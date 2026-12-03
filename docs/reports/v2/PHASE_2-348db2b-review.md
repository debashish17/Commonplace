# Evaluation review of 348db2b — 2026-12-04

Work package / gate: realistic evaluation readiness
Status: partial. Assertion adoption remains accepted; live evaluation is not yet budget-enforced.

Independent evidence:
- realistic-evaluation.test.ts: 6 passed. No live calls.
- New executable fake-provider probe: `pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/budget-review.ts`.
- Probe returned outputLimit=2000, recordedOutputTokens=5003.
- Timeout probe returned underlyingCompletedAfterTimeout=true, recordedOutputTokens=0.

Blocking findings:
1. BudgetedLlm never passes output caps or its AbortSignal to the provider. Promise.race stops waiting but does not cancel the provider operation. The 2000-token value is only a preflight estimate, not an enforced output limit. Record usage at the provider transport boundary, forward cancellation/output caps, and reserve budget before dispatch.
2. SDK retries remain hidden inside MetaLlm (maxRetries=1), while the wrapper always records retries=0. JSON length/4 omits system prompts/schema and is an estimate, not actual provider usage. Failed/timed-out operations can keep consuming resources while logged output is zero. Disable opaque retries for the evaluation adapter or explicitly budget each transport attempt; count failed/unknown usage conservatively. Validate positive finite integer limits and begin live elapsed timing at the live run, not before the deterministic pass.
3. scoreOne discards source type/revision and per-claim binding before scoring pooled source IDs. Its clarification branch unconditionally passes without validating candidates. r06 expects only `approved by`, not the actual approver; r04 expects only one owner despite requesting owners. The reused frozen scorer explicitly says extra claims are unverified. Keep that frozen scorer unchanged, but add a realistic scorer with exact gold values, per-claim evidence/revision checks, clarification candidates, and detection of unsupported extra claims. Do not label the current total as comprehensive factual-support accuracy.
4. Tests do not demonstrate the claimed guarantees: timeout checks fallback/failure, not provider abortion; retry check only requires >=1 call; default test never invokes the CLI or supplies its unused fake provider. Test the actual evaluator and fake HTTP transport, including SDK failures/retries and provider payload limits.

Progress accepted: deterministic/live passes now reset contexts separately; independent cases clear actor context; r05/r06 execute in sequence per mode. Full IDs/revisions are printed. Gold labels and explicit CLI arguments exist. The remaining work is evaluation validity and real transport enforcement, not another product-assertion redesign.

Files changed outside Owns: none (review report, handoff, diagnostic).
Requests: none. No paid calls authorized or made.
Next: one correction of the evaluation scorer and provider-boundary budgets, verified through fake HTTP without spend. Only then choose an authorized live budget. No Phase 3 or unrelated infrastructure work.
