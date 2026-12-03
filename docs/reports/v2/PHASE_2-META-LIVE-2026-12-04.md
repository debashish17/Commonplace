# First Meta Contributor live evaluation — 2026-12-04

Status: live integration exercised; no demonstrated quality gain over deterministic answers in this small sample. This is not release acceptance.

Authorization: owner selected Meta Spark Contributor with US$5 total ceiling. Used `muse-spark-1.3-contributor` at api.meta.ai, synthetic corpus only. Local credentials read through Node --env-file; never printed or committed. Preserved the existing uncommitted realistic-evaluation.ts edits and ran a separate diagnostic instead of altering them.

## Spend and execution

- One-question smoke test followed by 12-question run: 21 HTTP attempts, 20 successful responses, one initial planner timeout without usage. No automatic SDK retries.
- Reported totals: 26,911 input tokens, of which 4,932 cached; 22,704 output tokens including reported reasoning tokens.
- Official prices verified at https://dev.meta.ai/docs/pricing-rate-limits: Contributor input $0.10/M, cached input $0.002/M, output $0.20/M. Calculated known usage cost: **$0.006748564**, excluding unknown timed-out billing. This is a usage-based estimate, not a provider invoice.
- Separate transport guard: only selected model/official origin; no tools; at most 100,000 UTF-8 request bytes, 2,000 output tokens, 40 lifetime attempts in a durable ledger. Reserves $0.10 per attempt including failures before dispatch, a generous margin over bounded requests at verified rates. Total reserved allowance after this experiment: **$2.10**, not actual spend; maximum permitted by this runner is $4, below the authorized $5.
- Full run: 19 successful requests, no HTTP failures; clarification and CEO abstention needed zero provider calls. End-to-end case times 4 ms–24.94 s; median about 8.05 s. Smoke timeout adds 30 seconds outside those full-run timings.

## Observed product results

All 12 final responses, including claims/citations and metadata, were identical to a fresh deterministic replay with isolated context. This is **zero observed output improvement**, not evidence that the model itself lacks capability.

| Cases | Observed final behavior |
|---|---|
| 1–2: comparisons | Both Acme project dates shown correctly |
| 3–4: compound requests | Globex date, count of three tasks, all three owners retained |
| 5: history | Actual approved 1 Nov → 22 Nov transition, linked change citation |
| 6: approval follow-up | Correct actor ID `eval-person-08`; citation names Sara Kim, but answer exposes the ID |
| 7: ambiguous Acme | Clarifies with visible Payments Integration and Onboarding; Billing Portal is also an Acme project but omitted from choices |
| 8: approved vs pending | Approved 22 Nov distinguished from pending 29 Nov |
| 9: rejected Initech Core | Abstains; corpus has no rejected proposal for this project |
| 10 and 12: blockers | Recorded vendor-contract and search-index blockers returned |
| 11: CEO | Abstains without a model call |

Manual inspection found no invented final dates/owners/blockers in these outputs. This narrow familiar corpus does not establish general correctness, complete historical coverage or production readiness. Existing automatic 12/12 scoring was not used as acceptance.

## What the model traces revealed

1. **Planner vocabulary mismatch:** all ten full-run plan payloads parsed, but nine mapped to no recognized intents. Examples include `A comparison of milestone timing`, `get milestone`, `get owners`, and `get open task count`. Free-form schema-valid intent strings do not match resolvePlan's finite vocabulary. Deterministic intents therefore carry the questions.
2. **Valid facts rejected during answer adoption:** date assertions routinely cite the milestone alone. The server adds project names when rendering, then lexical support rejects those names unless the project is also cited. Counts sometimes cite the supporting tasks but omit the project record required by verifyAssertion. These are concrete model-to-validator mismatches.
3. **Whole-set rejection hides useful assertions:** history case 5 contained a correctly linked approvedChange plus a date assertion with the above citation problem. The final answer remained the deterministic claim, including original approver metadata. Similar extra date assertions accompanied useful blocker statements.
4. **Grammar mismatch for provenance:** for `Who approved that change?` the model returned an empty assertion list; the five assertion kinds do not directly express an approver fact. The deterministic path answers it correctly. Do not force an unrelated assertion kind to answer it.
5. More calls/latency currently add no visible benefit on these cases. Genuine injected adoption tests were necessary but insufficient to predict spontaneous model behavior.

## Next integrated AI task

Align planner output with an explicit allowed intent vocabulary and provide the exact constraints in the prompt/schema. Make deterministic rendering obtain authoritative linked context/citations itself, or clearly instruct the model on required evidence; do not weaken subject, revision or authority checks. Prevent an irrelevant extra assertion from discarding otherwise useful supported answers while retaining all requested facts. Add these saved real responses as regression fixtures before another paid run. Show names instead of actor IDs in user-facing answers. Leave unsupported assertion categories on deterministic paths until explicitly designed.

Then repeat the same small live comparison plus genuinely new paraphrases and measure adoption, completeness, correctness and latency separately. Do not reopen infrastructure review loops or claim accuracy from final fallback answers alone. No further paid calls made after this sample.

## Artifacts and reproduction

- `docs/benchmarks/v2/meta-live-review.ts`: guarded runner (loads credentials externally).
- `meta-live-smoke.json`, `meta-live-results.json`: full synthetic answers/citations and raw model response traces.
- `meta-live-ledger.json`: durable request/usage ledger, no headers or credentials.
- `meta-live-analyze.ts`, `meta-live-analysis.json`: offline deterministic comparison and parsed/mapped model output.

Offline analysis only: `pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/meta-live-analyze.ts`.
Live reruns spend against the same ledger and require the existing authorization scope; do not delete the ledger to reset the cap. No database or browser run was performed; this experiment used EvalRepo and the synthetic in-memory evidence store with a real model.
