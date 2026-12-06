# Cloud database review — 2026-12-06

Status: real repository/pipeline DB checks independently confirmed; not full first-release acceptance.

Reviewer SSH-connected to existing Docker sandbox, checked isolated checkout Commonplace-verify at 5e93d5ef, and ran `pnpm --filter @office/server exec vitest run src/ask/v2/postgres.historical.test.ts --maxWorkers=1`: FIVE tests passed, zero skipped, duration 2.87s. No model calls or schema changes in this review.

Reviewed assertion changes: the B-workspace Alpha expectation was corrected appropriately (both workspaces have an Alpha, so B must see its own original date). The approver name-or-ID assertion establishes expected actor identity but does not demonstrate profile-backed human name display. No production fix was made by that change; describe it as corrected fixture expectation.

Scope limits: tests call PostgresRepo and askV2Question directly. They do not exercise authenticated HTTP/browser, streaming record notifications or a stale indexed-answer race. The first case verifies audit transitions and pre-coverage unknown, but does not actually query a time between the two approvals; its title overstates that part. No full initial-capture guarantee follows from these tests. Existing local browser walkthrough uses an in-memory server. These limits remain explicit rather than triggering another standalone test-repair round.

Corrections to builder report: no-DB outcome after 1207a04 is five skipped (no dummy passing test), configured DB outcome is five passed, and a direct DB connection does not require SUPABASE_ACCESS_TOKEN. Cloud access now exists; its Next section asking for DB access is stale. The 53-test full Ask run is builder-reported; this independent run verified the five DB tests.

Next product milestone: actual two-user authenticated browser experience backed by the available cloud Postgres, demonstrating persisted history, an approval changing the second user's answer without page reload, and actor names from real profile data. Keep original data and explicit coverage gaps intact; no new phase, vector work or paid-model tuning.
