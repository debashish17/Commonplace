# Review 34a2b55 — authenticated browser milestone not accepted

2026-12-06. Both OpenCode sessions idle at review. No complete persistent-browser report or passing end-to-end result provided. Agent's last narrative says second user's new-date answer timed out.

Rejected changes: 5595644 introduced direct Postgres approval after failed UI/HTTP; 34a2b55 swallowed receipt assertions. This violates the task boundary and cannot prove browser approval. Fixture pre-clean also deleted rows by generic Alpha/Beta/project names in the shared workspace, not by this run's IDs; cleanup at test end was disabled.

Reviewer repairs: removed fallback approval block entirely; wait for the browser's POST for the exact pendingChangeId and require HTTP 200, removal of its card and visible approved receipt. Added data-change-id to the existing ChangeCard and select this run's exact card, rather than first pending card. Restored finally cleanup. Removed broad pre-clean queries. These changes restore meaningful acceptance rather than claiming the flow works.

Remaining: obtain one actual strict browser run with sanitized status evidence at the first failing boundary. Other non-fatal citation assertions and permissive approver checks remain to tighten before acceptance. Test data names in shared WORKSPACE_ID can collide across failed runs; isolate using run-specific names/IDs, never delete by common name. Do not start more concurrent sessions or repeated long runs while one is already active. Earlier accepted local demo and five Postgres tests remain valid; this flow still does not pass.
