# Model-path product review — 3bd8abf — 2026-12-02

Status: useful progress; free-form model answer acceptance still blocked.

Independent actual-pipeline probe (injected models; no spend) confirms earlier
negated date and "99 open tasks" cases are now rejected. Two simple variants
still replace the verified answer with unsupported assertions:
- "Acme Payments Integration has 99 tasks."
- "Acme Payments Integration is done."
Both cite the same valid milestone-date evidence, which supports neither claim.
Reproduce with docs/benchmarks/v2/ask-product-review.ts using the existing command.

Root cause: ground.ts:190 recognizes only "N open tasks"; unknown sentences reach
return true at line 204. The lexical gate ignores short numbers and treats done
as filler. This is a positive-acceptance/default design issue, not a request to
enumerate more regexes. Schema validation and a 12-case pass do not establish
general claim support. The earlier exact-composition fallback was relaxed before
its replacement was fail-closed. Keep model prose gated until fixed.

## Single next AI task

Make the model select typed factual assertions rather than validating arbitrary
prose with word matching. Use an internal discriminated schema for date, count,
owner, approved change, and source statement; bind subject, predicate, value,
time/authority and evidence IDs explicitly. Check each against request-scoped
structured facts, with exact subject/value relationships. Reject unknown claim
kinds and unsupported state/completion assertions. Render factual text and its
citations from the same accepted assertions; do not display an independently
generated prose answer carrying unrelated retained claims. The model can plan,
select relevant facts and order the response. Keep deterministic fallback.
No shared wire-contract change is implied: adapt verified internal assertions
to the existing EvidenceClaim response. Report if an actual contract change is
needed. Do not replace this with another list of phrase-specific exceptions.

Add challenge variations for omitted qualifiers, numbers in alternate wording,
unsupported completion, negated counts/owners and swapped project/value pairs.
Show accepted useful claims and rejected unsupported ones through the real flow.
No new infrastructure/dependencies/provider spend or browser/full-suite rerun
unless changed behaviour calls for it. Preserve the frozen evaluation.

Plan reporting correction: intents and interval influence work, but
pipeline.ts:166 still discards resolved.operations. Do not claim those operations
are executed. Either execute the bounded operations with explicit result budgets
or document the narrower intent-planning capability. This is secondary to safe,
useful displayed answers; no new indexing task.

Builder suite/browser figures were not independently rerun here. Review evidence
is the actual answer probe and code inspection, focused on the AI product goal.
No product code changed. Phase 3/deployment/live-quality approval remain closed.
