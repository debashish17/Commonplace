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
