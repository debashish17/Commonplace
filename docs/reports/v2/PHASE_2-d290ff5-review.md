# Review d290ff5 — initial capture works in memory; Postgres verification outstanding

Initial milestone capture is wired into normal Ask and existing historical projection already supports snapshot provenance. Reviewer strengthened conditional assertions to require actual answers (not silently allow abstention); 2/2 passed. Also exercised capture through Ask rather than calling only its helper, and added timer cleanup on failure.

Postgres NOT EXISTS without row locks/unique constraint is not concurrent idempotence: simultaneous captures can both insert baseline snapshots. Reviewer added ordered milestone FOR UPDATE locks before the insertion statement, shared with target locks taken by approval. Capture time is assigned after acquiring locks; next statement observes previously committed captures/approvals. No operational values or shared contract changes.

The builder report's tested commit 9887bc4 is incorrect; submission is d290ff5. Postgres acceptance is unverified, not passed: tests were memory-only and no DB run was supplied. No evidence supports a provider/semantic-quality claim. No paid calls in review.

Next: verify real runtime capture/approval/as-of and concurrent capture on existing cloud Postgres, preserving scoped fixtures and RLS. No repeat browser suite. If cloud unavailable, report exact external blocker and retain partial status. Initial history starts at first successful Ask capture, not record creation/startup; earlier history remains unknown. Silent capture failure currently leaves history unavailable rather than inventing it.
