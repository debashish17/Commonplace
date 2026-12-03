# Review of d3e6897 — 2026-12-03

Work package / gate: assertion adoption and realistic evaluation readiness
Status: five-kind adoption verified; evaluation preparation partial.

Evidence independently run:
- Focused server suites (assertion-output, pipeline, v2challenges, v2run, HTTP): 39 passed, 4 HTTP tests skipped because local Supabase was unavailable.
- Shared assertions contract suite: 3 passed.
- Realistic runner completed 12 deterministic questions without live calls. This is execution evidence, not 12/12 quality acceptance.
- Targeted lint of the changed runner passed. No cloud/browser or paid calls.

Accepted: distinct citation sets/rendered statement text now prove positive adoption for all five assertion types, including approvedChange. Existing negative tests pass. No further assertion review loop is required for this assignment.

Reviewer small fixes:
- Require explicit `--live` plus a key; an inherited LLM_API_KEY alone no longer starts chargeable requests.
- Replace the broken copied benchmark script with a thin entrypoint importing the actual runner.
- Rename no-model results from injected to deterministic: the runner supplies no LLM in that branch.

Remaining evaluation work:
1. No expected-answer labels, coverage/support/citation/refusal scoring, or pass/fail decisions exist for the 12 new cases. Output shortens citation IDs, omits revisions and loses clarification candidates. Preserve full responses and score against separate synthetic gold labels. For example r12 actually answers `Blocked: search index rebuild pending`, contrary to the consolidated report's description as missing evidence. Do not call all executed cases correct.
2. The advertised request-wide timeout is not used by this runner/pipeline. The adapter's per-request timeout and SDK retry are separate from application validation retries. No run-wide provider-call, token or monetary budget is enforced or measured. Retrieval limits and assertion bounds do not cap provider spend. Implement enforceable limits and usage reporting before calling a live run budgeted.
3. Baseline and live questions share process-local context keyed by the same user/workspace, with baseline immediately preceding live. This contaminates follow-up comparison. Isolate each mode's sessions; replay intended prior turns within each mode. Keep unrelated questions separate.

Files changed outside Owns: none under reviewer small-fix authority.
Requests: none; live calls remain unauthorized.
Next: complete evaluation preparation as one task (gold scoring, isolated conversations, actual call/token/deadline limits and reporting). Then agree provider/model and budget for a live run. No infrastructure review loop or Phase 3.
