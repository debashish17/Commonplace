# Phase 1 review — 2026-11-27

Work package / gate: V2-1A–1D / V2-G1
Status: partial — useful contracts and prototypes, but the Phase 1 memory and
retrieval foundation is not complete. Phase 2 should not start yet.
Reviewed baseline: `7799e9d`; submitted implementation: `9f24cb0`.

## Overall assessment

The principal gap is implementation completeness, not cosmetic quality or merely
an unavailable database. The new history, search and indexing modules are mostly
isolated helpers. Jobs are never written by source transactions, no persistent
worker exists, the search path does not execute PostgreSQL full-text queries,
and no original/structured/FTS/hybrid comparison is wired into the evaluator.
Creating tables and testing standalone helpers does not provide those behaviors.

The legacy Ask route remains in place and V2 defaults off. An abstention-only V2
endpoint is appropriate before Phase 2; this review does not require prematurely
implementing the Phase 2 answer experience. It does require Phase 1's backing
services to work end to end through test/service interfaces.

## Material findings

### [P1] Indexing is not durable, transactional or protected against stale writes

`apps/server/src/indexing/jobs.ts:32` stores jobs and processed revisions solely
in Maps. `LEASE_MS` is unused; there is no persistence adapter, lease ownership,
backoff or database worker. Repository approval/meeting writes do not enqueue
`indexing_jobs`; searching the source finds no SQL insert/claim/completion path.

At `jobs.ts:71`, `work(job)` executes before checking the processed revision.
Independent probe: process revision 2, then revision 1. The external output becomes
revision **1**, while `processedRevision()` still reports **2**. A fresh queue
instance also loses every pending job. The existing “crash” test reuses the same
object and the “older completion” test never checks the external write.

Complete the transactional outbox, persistent worker/leases and atomic revision
fence on the actual stored output. Test restart with a new process/store handle,
overlapping workers, late completion, rollback, bounded retries and delete/revoke.
An in-memory implementation may mirror the contract; it cannot establish durability.

### [P1] Evidence freshness and endpoint authorization are not enforced

`apps/server/src/memory/store.ts:31` keys documents by content hash, retaining old
and new current versions. Independent probe: upsert revisions 1 and 2, then search;
both return as `current`. The Postgres upsert at `memory/postgres.ts:67` has the
opposite problem: it overwrites without a revision comparison, so late older work
can replace newer text. Neither read path revalidates source existence/revision.

`addLink` in both stores checks only the supplied workspace label, not ownership
of the meeting/entity endpoints. The in-memory probe accepts a nonexistent
meeting and foreign-project identifier. SQL's meeting-only FK is not a composite
workspace/meeting constraint, and the polymorphic entity has no endpoint check.
There is also no integrated source-change/delete/revocation invalidation path.

Complete endpoint validation against authorized source records and a consistent
revision/tombstone lifecycle in both stores. Verify stale content and foreign
endpoints cannot enter candidates, not only that a caller cannot change the
top-level workspace label. Exercise this against real Postgres/RLS.

### [P1] Historical truth and stale-conflict contracts are incomplete

The provenance migration seeds dates in `history_coverage`, but captures no
initial operational snapshots. That table is not read by a history service.
`memory/history.ts:26` accepts unscoped rows, ignores the coverage boundary and
missing links, and returns the last patch rather than reconstructing accumulated
state. An independent probe returns an unlinked legacy audit's value as history.
`toMemoryEvents` assigns revision 1 to every event, regardless of actual state.

Postgres proposal storage captures no expected revision. Approval compares only
proposal fields, unlike the in-memory revision check; a change away and back can
therefore evade the promised revision conflict. `db/postgres.ts:584` fabricates
`currentRevision=1, expectedRevision=0`; zero violates `StaleConflictBody`.

Complete persisted expected/actual revisions, scoped timestamp-based snapshots
and history coverage, and real linked event revisions. Preserve known unknown
legacy history. Test multi-field changes, same-timestamp ordering, change-away-
and-back, incomplete proposal-before fields, restart and actual PostgreSQL
concurrent approvals. Keep memory/Postgres behavior aligned.

### [P1] PostgreSQL retrieval and comparative verification are still missing

`retrieval/search.ts:82` reads all workspace documents and performs JavaScript
substring matching. The SQL store only selects rows; no query uses the new `tsv`
index. The structured helper returns counts and owners but no dates/history.
Entity links do not constrain retrieval, and the hybrid function receives a raw
document array rather than a claims-scoped retrieval service. Model/version/
dimension checks and persisted vector retrieval are not connected.

Implement the agreed claims-scoped service with bounded structured current/history
and actual PostgreSQL FTS operations. Connect source ingestion, links and indexing
through dependencies or an executable service harness. Add reproducible comparison
of original, structured and FTS retrieval; hybrid quality requires the separate
approved embedding configuration. Source access must be enforced before ranking.

Docker/psql were not available on PATH during this review. Live-provider approval
is also still pending. These legitimately block live acceptance; they do not
explain or complete the missing database/service implementation above. The new
migrations have no live execution evidence, and the new Phase 1 tests contain no
Postgres migration/concurrency/retrieval suites awaiting that environment.

## Small fixes completed directly

- Transcript offsets now preserve speaker prefixes, whitespace, CRLF and blank
  lines in the source coordinate system. A regression round-trips every excerpt
  through the original transcript, including chunks over 500 characters.
- Context selection now prioritizes current/approved evidence ahead of statements
  under both token and result-count budgets. A regression gives a statement a
  higher rank and verifies the current value survives a one-item budget.
- Both defects were reproduced before changes. Existing tests and timeouts were
  preserved; no dependencies or shared contracts were changed.

## Verification

Independent probes are saved in `docs/benchmarks/v2/phase1-review-probes.json`.

- Full server suite: **54 files, 308 passed, 39 skipped**, exit 0 (472.44 s),
  including the two added regressions. Command from `apps/server`:
  `node node_modules/vitest/vitest.mjs run --maxWorkers=1 --no-file-parallelism`.
  Full output: `docs/benchmarks/v2/phase1-review-server.log`.
- Shared, server and web TypeScript checks passed, exit 0, using
  `node node_modules/typescript/bin/tsc --noEmit -p <package>/tsconfig.json`
  from the root for each package, sequentially.
- ESLint passed, exit 0: `node node_modules/eslint/bin/eslint.js apps/server/src
  apps/web/src/api packages/shared/src/api/v2 --max-warnings 0`.
- Shared legacy/V2 API contract tests: **31 passed**, exit 0 (8.57 s).
  Command from `packages/shared`: `node node_modules/vitest/vitest.mjs run
  src/api/api.test.ts src/api/v2/v2.test.ts --maxWorkers=1 --no-file-parallelism`.
- Server tests exercised real local HTTP/server boot plus legacy approval,
  receipt and Ask behavior. The browser demo/full web suite, build, live database
  migrations/RLS and provider-quality runs were not rerun or claimed passed by
  this review. Database-dependent skips remain explicit.
- The six independent probes demonstrate gaps that the green suite misses;
  passing existing tests is not acceptance evidence for unimplemented paths.

Review changes are limited to two server helpers and their tests, these reports,
the handoff checkpoint, and saved verification artifacts. No dependency, shared
schema, database or hosted-service changes were made. Existing tests/timeouts
were preserved. The working tree was clean at the start of this review.

## Single completion assignment

Finish Phase 1 against the existing phase brief, using the four findings above
as acceptance gaps. First complete the shared source-revision/history/outbox
lifecycle; then connect authorized ingestion, FTS and worker recovery into one
executable flow. Add integration tests before declaring those paths complete.
Fix routine issues autonomously; do not seek review after every helper or subtask.
Keep provider spending, new dependencies and hosted changes outside authorization.
If local DB access remains unavailable, keep its tests and report acceptance as
unverified. Do not substitute fake vectors or Maps for promised live/durable
capabilities. Return once with phase-level results and truthful limitations.

Next: finish Phase 1; do not start Phase 2. Existing package reports' “passed”
claims are superseded by this review wherever they imply complete Phase 1 behavior.
