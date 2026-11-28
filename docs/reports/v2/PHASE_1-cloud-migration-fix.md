Work package / gate: V2-1D / Phase 1 sandbox startup
Status: partial
Done:
- Corrected the unexecuted vector migration: retained vector storage but deferred
  the HNSW index until an embedding model/dimension is approved.
Evidence:
- Owner's cloud startup failed in 20261127000003_v2_vector.sql with SQLSTATE
  22023: column does not have dimensions. Earlier migrations applied in that run.
- pgvector documents dimension-specific expression/partial indexes for an
  unconstrained vector column: https://github.com/pgvector/pgvector#can-i-store-vectors-with-different-dimensions-in-the-same-column
- Live rerun pending in the owner's sandbox; no local Docker available. No
  TypeScript changed; unit tests cannot validate this SQL startup failure.
Deviations: vector-index creation deferred explicitly, not marked complete.
Files changed outside Owns: none (allocated V2-1D migration and report).
Requests: none.
How to verify: pull this branch in the sandbox and rerun pnpm db:start. Confirm
  all migrations finish before seeding or running the real database tests.
Open questions: approved embedding provider/model/dimension remains required.
Next: sandbox database checks and Phase 1 review; Phase 2 not started.

Follow-up: cloud startup succeeded after a26aa3d. Owner's server test run
reported 353 passed, 1 failed, 8 skipped (59 files). The failure was the legacy
"applies every change type" test saving two task proposals at revision 1 and
expecting both to apply. Phase 1 deliberately rejects the second as stale.
Owner explicitly approved correcting that test. It now saves/approves each
operation in sequence with all outcome assertions retained. A separate real
Postgres regression saves both proposals together and checks revision 2 vs 1,
pending status, and unchanged task, audit, outbox and snapshot rows on rejection.
Database execution of these changes is pending the sandbox rerun; the earlier
cloud run is not evidence that the new test passes.
