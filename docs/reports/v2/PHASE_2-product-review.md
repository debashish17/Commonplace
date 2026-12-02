# Ask V2 product review — fed0ec7 — 2026-12-02

Status: partial. Meaningful UI/API and fixture-demo progress, but the main AI
outcomes are not yet implemented broadly enough. No infrastructure review loop.

## Independent answer probes

Ran the actual askV2Question pipeline on the existing frozen corpus, without
network/model spend. Repro: `docs/benchmarks/v2/ask-product-review.ts`.
Command: `pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/ask-product-review.ts`.

| Question / check | Observed |
|---|---|
| Which projects are blocked? | Abstains despite corpus blockers |
| Compare Acme Payments Integration and Acme Billing Portal status | Asks to choose one of the two explicitly named projects |
| How many open tasks does Acme Payments Integration have? | Returns its go-live date, no count |
| Project status, then Who owns it? | Status works; follow-up abstains |
| Valid-shaped model response with unsupported narrative | Displays “All projects are complete and the customer has paid $1 million.” alongside a milestone-date citation |
| Last month, reference 2026-12-02 | Interval ends 2026-12-02 instead of 2026-11-30 |

The unsupported narrative is an injected deterministic model response, not a
claim about an observed paid model run. It proves the pipeline accepts it.

## One next assignment: finish the actual question-answering flow

1. **P1 — Execute a useful bounded plan.** `pipeline.ts` calls llm.plan but
   discards its output. Resolution holds only one project/account, and a keyword
   dispatcher selects one canned answer; unknown intents silently return a date.
   Implement multi-entity reads, counts and multi-intent composition. Distinguish
   explicitly naming two projects from ambiguity. Resolve ordinary follow-ups
   from scoped project/account references (currently only change-approver works).
   Re-read authorised data each turn. Clarify unsupported ambiguity, not a clear
   count/comparison question. Prove the questions above plus natural paraphrases.
2. **P1 — Ground what the user actually reads.** `finishAskV2` copies raw.answer
   from any schema-valid model output while retaining unrelated deterministic
   claims. `ground.ts` checks IDs only: not claim support, revision, authority or
   offsets. The model is sent reference metadata rather than full structured
   facts (milestone values/owners etc.). Give it bounded substantive evidence,
   validate model claims, then render only supported claims. Reject the probe's
   invented completion/payment statement. Schema-valid is not evidence-supported.
3. **P1 — Retrieve relevant, temporally correct evidence.** The why path searches
   the entire workspace for the literal word “blocked”, with no selected-project
   linkage or source revalidation. Do not explain one project's delay using an
   unrelated meeting. History reads proposed before/after, hardcodes revisions
   and derives coverage from workspace audit min/max rather than target coverage.
   Use linked approved events/actual values and explicit unknown history. Resolve
   calendar boundaries in the requested timezone; distinguish last month from
   since last month. This is answer correctness, not optional index hardening.

## Evaluation interpretation

Builder's 82.5% is a fixture-corpus score, not verified general answer accuracy.
Citation integrity means IDs exist in the authorised set, not that they support
the claim; empty citations on abstentions also pass that check. The baseline
and V2 latency timers cover different work (old wraps runBaselineQuestion; V2
starts after corpus/store setup), so do not present these as comparable latency.
Keep frozen scores, but add separately labelled product challenge cases above,
paraphrases, unrelated same-workspace meetings and deliberately unsupported model
outputs. Do not tune to held-out answers or overwrite the frozen evaluation.

Acceptance for next integrated review: actual UI/API gives useful counts,
comparisons, blockers, history and follow-ups; every displayed assertion is
supported by relevant authorised current/historical evidence; unsupported model
claims are removed/abstained. Show old vs V2 answers for those cases, not just a
single percentage. Reuse the passing original demo unless changed behaviour
requires a rerun. No embeddings, provider change or paid calls needed to prove
this deterministic/injected-model behaviour. Live model quality remains unverified.

No product code changed in this review. Reported full-suite/browser passes were
not repeated; independent work focused on product outputs and their code paths.
Files outside Owns: none (review diagnostic/handoff).
Next: one integrated AI correction; no Phase 3/deployment.
