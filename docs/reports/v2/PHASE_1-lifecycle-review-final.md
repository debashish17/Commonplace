# Lifecycle review and AI priority — 2026-12-02

Work package / gate: review of b825430
Status: lifecycle repair accepted for continued AI implementation; V2-G1 overall partial.

Done: inspected publication transaction, claim tokens/expiry, durable deletion
and retry limits/backoff. Relevant cloud source hashes matched local b825430.
Independent targeted cloud run: 27 passed, 3 DB-unavailable placeholders skipped.
Found and fixed one small regression: atomic publication bypassed the store's
membership check. Added a revoked-member test first (failed), restored the check
inside pgWriteEvidence with a membership row lock, reran: 28 passed, 3 placeholders
skipped; server typecheck and targeted lint passed. No existing assertions weakened.

Evidence: cloud logs /tmp/lifecycle-review-tests.log,
/tmp/revoked-member-before.log, /tmp/lifecycle-review-final.log,
/tmp/lifecycle-review-ts.log. Earlier Chromium demo remains passing evidence for
the unchanged legacy flow; not rerun for this internal fix.

Owner direction: stop repeated infrastructure-detail reviews; focus effort on
the V2 AI improvements in the plan. Next work follows docs/v2/AI_FOCUS_HANDOFF.md.
This changes implementation priority, not the truth of unfinished acceptance.
Historical coverage, source freshness and live embedding/model quality remain
open; implement the pieces required for correct AI answers as part of that flow.
No deployment or paid model calls authorised by this review.

Files changed outside Owns: none (reviewer small-fix authority, tests and handoff).
Requests: none.
Next: answer-quality implementation and one integrated review; do not reopen
unrelated indexing hardening unless an answer/access correctness defect needs it.
