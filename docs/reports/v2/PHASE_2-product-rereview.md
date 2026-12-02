# Product re-review of c8b677a — 2026-12-02

Status: deterministic AI workflow improvement verified; release/live-model gates open.

Independent rerun of docs/benchmarks/v2/ask-product-review.ts confirmed:
workspace blockers, explicit two-project comparisons, task counts, owner
follow-ups, rejection of the invented payment narrative, and last-calendar-month
end date now work on the corpus. This closes the earlier concrete product probes.
No unrelated infrastructure review or expensive browser/full-suite rerun.

Two additional injected-model probes exposed semantic grounding limits:
- "Go-live is not 2026-11-22" was accepted despite the positive dated fact.
- "has 99 open tasks" was accepted with unrelated milestone evidence.
Token overlap is not entailment: FILLER ignores negation/authority/status words
and short numeric tokens are skipped. Exact record IDs do not fix this.

Reviewer containment fix: model narrative may now change whitespace only relative
to the independently composed answer. Unsupported semantic rewriting falls back
to that answer. Added regression checks for both cases; existing assertions stay
unchanged. This deliberately limits live-model paraphrasing pending real support
validation; it is NOT a claim that claimSupported now proves semantic truth.
The model adapters remain available; no network calls or spend were used here.

Validation: pipeline suite 11/11 passed; server typecheck and targeted lint checked
at this checkpoint. Builder's 398-server-test and browser passes are reported
evidence, not independently rerun in this review. Frozen 87.5%/85% are synthetic
fixture scores, not general AI accuracy. Report correct abstentions and excess
refusals separately: a count such as 15/12 is not an accuracy metric.

Next: evaluate the actual model-backed planner/answer path against varied unseen
questions, including relational reversals, pending-vs-approved authority, counts,
negation and excessive refusal. Model planning remains advisory rather than an
executed model-generated plan. Keep the verified deterministic fallback; improve
semantic support before allowing free-form model prose to replace it. Use injected
models until live provider/model/budget is explicitly approved. Historical initial
capture and source revisions remain release limitations, not permission to guess.

No Phase 3 or deployment. Small reviewer fix under the owner's existing authority.
