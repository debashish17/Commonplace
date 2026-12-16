# Next assignment: make Ask V2 useful end to end

Owner direction (2026-12-02): focus on improving the AI, not repeated indexing
hardening. This assignment overrides the previous strict phase-by-phase work
ordering for the AI slice below. It does not declare any unfinished gate passed.

Read AGENTS.md, START_HERE.md, PHASE_2_ASK.md, approved 1A contracts/reports,
PHASE_1-lifecycle-review-final.md, and master plan sections 2, 4 and 5. Preserve
the locked stack, original Acme demo and existing /ask. No new providers, paid
calls, dependencies or public deployment without existing explicit approval.

Deliver one coherent Ask V2 flow through the existing panel/API, with:
- Current status and blockers across multiple visible projects, not just Acme.
- Correct owners, dates and counts from structured records.
- Historical changes over explicit time intervals using approved events and
  reliable snapshot coverage; disclose unknown history instead of inventing it.
- Bounded entity/date resolution and planning; clarify ambiguous names/dates.
- Cited claims that distinguish approved facts from meeting statements and
  pending/rejected proposals; explain missing evidence or abstain where needed.
- Scoped follow-ups that retrieve fresh evidence rather than treating previous
  generated prose as facts. Recheck access and source revisions before answering.

Owns: the Phase 2 Ask/planner/grounding/UI/API files listed in PHASE_2_ASK.md;
lead approves the minimal route/dependency wiring needed for this assignment,
plus Phase 1 history/retrieval integration needed to make these answers correct.
Do not change shared contracts casually: preserve approved shapes or report a
specific mismatch. No unrelated scene, multiplayer or deployment work.

Use structured SQL + Postgres FTS first, as the master plan prescribes. Do not
block this slice on embeddings or claim semantic improvements from fake vectors.
Implement through LlmClient with validated outputs and deterministic fixture
coverage. Live model validation is separate if configured access/spend is absent.

Evidence: run representative multi-project, historical, ambiguous, follow-up,
pending-vs-approved and missing-evidence questions through the actual flow.
Compare old vs V2 answers on the same independently labelled cases; show answers,
citations, correctness/abstention and latency, not only passing helper tests.
Keep development and held-out evaluations separate. Verify two-user approval
freshness in the browser. Run checks relevant to changed behaviour and retain
existing tests. Do not repeat unchanged expensive suites after every tiny edit.

Finish with one report: working user-visible behaviour, comparison evidence,
remaining limitations and exact verification commands. Commit and stop for one
integrated review. Phase 1/2 release gates stay open until their criteria are met;
no Phase 3 work. Escalate only consequential design/permission blockers, not
routine implementation choices.
