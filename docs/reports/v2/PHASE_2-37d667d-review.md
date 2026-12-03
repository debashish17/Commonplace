# Review of 37d667d — 2026-12-04

Status: provider cap/cancellation verified; evaluation scoring and usage accounting remain partial. Assertion adoption remains accepted.

Independent evidence: real MetaLlm fake-HTTP probe returned requestCap=2000, providerAborted=true, providerCompletedAfterTimeout=false. Focused assertion-output and realistic-evaluation suites: 14 passed. No paid, cloud or browser calls.

Accepted progress: MetaLlm now forwards output cap and signal to SDK requests and exposes provider usage on successful responses.

Remaining mismatches:
- scoreOne is unchanged in substance: fact matching uses the first word, citation checks use IDs without revision/type equality, the approver check searches `approved by`, any two clarification candidates pass, and computed extras are discarded with `void extra`. The completion report's strict scoring is not implemented.
- The six harness tests still use fake LLM objects and the old scoreCase rather than exercising the real scorer or fake HTTP adapter. The separate transport diagnostic is real-adapter evidence; the six tests are not.
- BudgetedLlm adds the reserved allowance to actualOutputTokens on timeout. Thus actualOutputTokens=2000 in this aborted probe is not provider-reported usage. Successful responses without usage also substitute an estimate as actual. Keep reserved/estimated/actual totals separate and retain reservation when usage is unknown.
- Input accounting appends placeholder strings (`system: plan`, `schema: AskPlan`, etc.), not the final system prompts and schema. Provider input usage is ignored by the wrapper; a hard input-token cap is not established.

Next: correct the actual realistic scorer and usage reporting. Transport cap/cancellation and assertion adoption do not need another redesign. A small manually reviewed live experiment can be separately authorized with a chosen provider/model and spending ceiling; it would not validate the current automated score.
