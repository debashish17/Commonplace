# Review of live retest cfb7e25

2026-12-05. Accepted as evidence of working live planner/assertion integration, not as a release gate or proof of general AI quality.

Verified: 30 focused tests passed (live-alignment, assertion-output, pipeline). Replayed the NEW retest artifacts through current code using `live-alignment-review.ts --retest`. Eight cases differ from deterministic fallback, sometimes in citations alone. Comparison owners and history extras are now removed in cases 1–5; the multi-intent questions retain dates/counts/all three owners. Follow-up returns Sara Kim. No new paid calls during review.

Ledger: 21 prior attempts preserved exactly, 19 new attempts all HTTP 200, 40 cumulative; authorization $20, conservative reservations $4. The report's ~$0.0132 cumulative cost is an estimate from known usage, not a complete bill: the earlier unknown timeout remains unpriced. $16 is remaining reservation headroom, not actual billing balance.

Correction to builder report: the focus filter does NOT make blocker answers keep only one form. Replaying retest cases 10 and 12 yields both `Meeting statement: Blocked because ...` and `Blocked: ...`. Case 8 also repeats approved date/history information. The existing replay command without --retest reads the FIRST experiment, not the new retest; this reviewer added the explicit flag. There were no new regression tests for the focus filter in the submission.

No release-blocking correctness regression found in this focused review. Non-blocking relevance/duplication work belongs in one coherent answer-usefulness assignment. Next: independently specified new questions and follow-up sequences, retain complete evidence while reducing repetitive answers, then one bounded live comparison. Avoid more tuning solely to the familiar 12 cases. Existing Phase 1/2 gates remain open; no Phase 3.
