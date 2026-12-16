# Commonplace V2 progress review, 12 December 2026

**V2-3A at 3e120e2 · partial · G3 open.** Reviewed against the [original roadmap](../../../Commonplace_V2_Technical_Improvement_Plan.md), [implementation plan](../../V2_IMPLEMENTATION_PLAN.md) and [Phase 3 delivery brief](../../v2/PHASE_3_DELIVERY.md).

## Approval finding

**High priority.** In a direct processMeeting probe with an injected extractor, the transcript “Maya: Review the invoice totals.” supported a proposal titled “Refund the customer in full” labelled as a decision. The quote matched exactly and approvalBlockers returned an empty array. No operational write was made. This demonstrates a validation gap, without estimating how often Ember would make this mistake. In apps/server/src/meetings/pipeline.ts lines 228–247 the task survives quote validation and owner/date filtering without checking the action itself.

The same probe confirmed that omitting evidence drops the item and that invented Arjun and 2027-09-15 fields are removed when the quote is supplied. The keyed PostgreSQL save now inserts the meeting, proposals and jobs in one transaction. Its concurrent behaviour still needs real database verification. The cloud Supabase containers were reachable during review.

I reran the meetings directory, HTTP Phase 3 and route suites. All 48 checks passed across seven files. The following live and browser results are from the implementation reports, not fresh runs.

## Progress against the six phases

| Phase | Delivered | Remaining or changed |
| --- | --- | --- |
| 0 · Baseline | Original behaviour preserved and 120 questions frozen across 200 meetings and three workspaces. | Numeric cost and latency thresholds were never frozen. |
| 1 · Retrieval | Postgres indexing, retry and deletion handling, scoped structured and text search, linked audits and milestone history. | History moved earlier. Evidence before recorded coverage remains limited. Vector search and hybrid ranking still lack a comparative acceptance result. |
| 2 · Organisational intelligence | Multi-project Ask, time windows, blockers, owners, clarification, citations, approval follow-ups and fresh answers after approval. | G2 was deferred by owner decision. A full live Ember evaluation and human assessment of claim support remain open. |
| 3 · Meeting intelligence | Paste text, inspect quotes, speakers, conflicts and missing details, approve or reject. Keyed retries reuse submissions. | Action support, cross-type duplicates and live database verification remain. Live audio is separate scope. |
| 4 · Performance | Some request limits landed earlier. | Multiplayer load, recovery, rendering and end-to-end AI performance work remains. |
| 5 · Production | Development demonstrations only. | Production checks, deployment, recovery rehearsal and published benchmarks remain. |

## What the measurements establish

- [G2 assessment](PHASE_2-G2-ASSESSMENT.md) reports 5/40 original vs 28/40 V2 on the same held-out literal check. The split has been seen previously. On answerable questions the proxy scored 69/99 against an 80% target. Name vs ID differences penalise some correct answers. Citation ID membership passed 120/120, while 95% human-rated claim support remains unmeasured. Spark matched the deterministic 28/40. The historical Spark reservation estimate is at least $18.50 of $20 and actual billing is unknown.
- [Retrieval follow-up](PHASE_2-2C3-RETRIEVAL-MEASUREMENT.md) at d2996c7 improved development top-five evidence coverage from 94/134 to 132/134. The measured answers stayed the same. Held-out and live retrieval remain unverified.
- [Meeting delivery](PHASE_3-MEETINGS.md) reports that a browser approval moved the milestone to 22 November 2026. Six unseen synthetic transcripts scored 88.9% item F1 with two false positives. Six development cases scored 76.2% with a suggestion labelled as a decision and invented fields on false positives. Item F1 alone cannot establish field correctness.

**Next.** Ember was assigned the action-support and duplicate fixes plus isolated Postgres replay verification. Review the resulting approval workflow at G3. No Phase 4 work or deployment started in this review.
