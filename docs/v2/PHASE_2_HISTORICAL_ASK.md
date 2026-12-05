# Assigned: trustworthy historical answers through Ask V2

Owner authorizes automatic next-task delegation. Stop iterating on cosmetic claim merging. Deliver one meaningful original-V2 capability: answer what a project milestone was at a past date, what changed in a period, and who approved those changes, with honest gaps. This is the previously authorized Phase 1 history/Phase 2 Ask integration under AI_FOCUS_HANDOFF, not Phase 3.

Read AGENTS.md, START_HERE.md, AI_FOCUS_HANDOFF.md, PHASE_1_MEMORY.md (history/snapshot tasks), PHASE_2_ASK.md, their named prerequisites, master V2 plan sections 2/4/5, architecture 12.5–12.6, and docs/reports/v2/PHASE_2-51bdf66-review.md. Inspect actual code before choosing changes. Current history helpers exist but Ask imports coverageFor, not valueAsOf; current coverage comes from primary-target audits. Determine what is truly wired before claiming any missing implementation.

## Product outcomes

- Through existing Ask V2 API, distinguish "What is the go-live now?", "What was the go-live on DATE?", "What changed between DATE and DATE?", and "Who approved that change?". Reuse bounded validated planner/resolver and deterministic factual grounding. Do not answer a past-state question with today's value. Handle an ambiguous date/entity by clarification rather than guessing.
- Connect available authorized snapshots and linked approved audit events to historical retrieval. Initial capture time is the start of known coverage, never retroactively label today's snapshot as past truth. Never reconstruct a full historical record from a patch that establishes only one field. No audit in a period is not automatically proof of no changes or complete coverage.
- Missing snapshots/fields/history must yield explicit partial/unknown coverage. Distinguish proposal, rejection, meeting statement and applied approved event. Preserve actual before/after values, actor and recorded revision. Two-project history must keep each project's identity and disclose gaps independently; do not silently borrow primary-project coverage for another.
- Scoped follow-ups re-read authorized records. Preserve working current answers, original demo, no autonomous writes and existing citation/authority/subject guarantees. Keep exact-identity deduplication; do not reintroduce prose merging or another model-verifier loop.

## Work and evidence

First write a small independent scenario with an initial captured date, two subsequent approved changes at distinct times, a rejected/pending proposal, a second project with incomplete coverage, and another workspace. Use it to drive API/pipeline tests for before capture, between approvals, after approvals, interval history, actor follow-up, missing field, cross-project and cross-workspace behavior. Assertions must verify actual expected values/citations/coverage, not just successful execution or current fallback. Freeze expected facts before implementing.

Implement the smallest necessary server integration. If useful infrastructure is already present, wire and verify it instead of replacing it. Run focused pipeline/HTTP/history tests, server/shared typecheck/lint, and existing relevant regressions. Use available existing real-Postgres access only if already configured; do not reset a hosted DB or spend hours repairing expired cloud access. If unavailable, report DB/browser integration unverified and retain it as an open gate. Do not fabricate live validation.

Owns necessary apps/server Ask V2, memory/history, repo read interfaces/implementations, fixture/eval adapters and tests, report docs/reports/v2/PHASE_2-HISTORICAL-ASK.md and START_HERE.md checkpoint. Lead approves minimal internal server interface/wiring changes needed for this slice. Existing snapshot persistence may be used; if a new migration/shared public contract is essential, document concrete proposed shape and reason rather than silently broadening scope. No new dependencies/services, unrelated indexing hardening, scene/UI redesign, paid model calls, ledger edits, deployment, push, Phase 3 or subagents. Preserve original live artifacts and frozen corpus/scorer.

Finish with one candid report: before/after user examples, exact checks run, code paths connected, scope/coverage limitations and remaining release gates. Commit task files and stop for review. Do not declare all Phase 1/2 gates passed from this bounded slice.
