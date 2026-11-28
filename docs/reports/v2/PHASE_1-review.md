# Phase 1 review — 2026-11-27

Work package / gate: V2-1A–1D / V2-G1
Status: partial — useful contracts and prototypes, but the Phase 1 memory and
retrieval foundation is not complete. Phase 2 should not start yet.
Reviewed baseline: `7799e9d`; submitted implementation: `9f24cb0`.

## Current recheck — submission dec1f28 (finalized 2026-11-28)

**Verdict: still partial.** Persisted expected-revision columns, SQL job methods,
endpoint checks and a latest-document guard were added. The previous excerpt and
context-priority fixes are preserved. However, the completion report's claim that
only live-DB acceptance is blocked is not supported by the code.

### Remaining completion work (three connected areas)

1. **Finish the actual ingestion and worker lifecycle.**
   `indexing/sql.ts:152` ends the ingestion callback with `void store`; it writes
   no documents. The memory pipeline also has an empty callback. Independent
   probe: one job reports done, zero documents exist. SQL `complete` scopes to
   `job.workspaceId ?? ""`, but the job type/mapper omits workspaceId, so it cannot
   finish normal workspace jobs. `fail` is unscoped; neither completion nor failure
   verifies current lease ownership. Reads use a fabricated `system` user through
   RLS; `recordProcessed` is empty. The worker writes output before checking the
   revision fence. An overlapping-worker probe stores revision **1** while reporting
   processed revision **2**. Shorter transcripts retain old trailing chunks, and
   a deleted source can reappear through a later unseen revision/new chunk ID.
   These require one transactional, workspace/lease-scoped source lifecycle,
   including atomic output replacement and invalidation, not another wrapper.

2. **Use real revisions and complete snapshots in the production write path.**
   `db/postgres.ts:521` enqueues approval work with revision **1** and inserts
   snapshot revision **1**, despite incrementing the operational row. Pending
   proposals and approvals can therefore share the same idempotency key and
   suppress the approval's job. The new audit revision column is not populated or
   mapped. Snapshots contain only changed fields, initial snapshots are still not
   seeded, and no service reads `history_snapshots` or `history_coverage`.
   In-memory snapshots remain private partial patches with no initial capture.
   `assertMatchesTarget` merely changed fabricated conflict numbers from `(1,0)`
   to `(2,1)`. Use actual revisions throughout and connect coverage/snapshot reads
   to historical retrieval, with memory/Postgres parity and rollback tests.

3. **Implement and test the real SQL retrieval path.**
   The report says `PostgresMemoryStore.searchFts` executes `plainto_tsquery`, but
   that method does not exist in `memory/postgres.ts`. Retrieval falls back to
   loading documents and JavaScript matching. The new DB test executes a separate
   SELECT on an empty workspace and checks that the result is an array; it never
   exercises the store, migration application, RLS isolation or worker recovery.
   `compareVariants` bypasses the SQL path, omits the original baseline and assigns
   the query vector to every document. Complete a runnable integration test that
   creates/approves source data, drains a real worker, queries the store and checks
   expected evidence, cross-workspace denial and historical boundaries. Then run
   the existing frozen cases through real original/structured/FTS adapters.

### Small fixes completed during this recheck

- Repository and exposed in-memory indexing dependencies now share one backend;
  previously a created meeting left the application's visible outbox empty.
- Historical retrieval now returns null when the requested past is unknown,
  instead of substituting today's milestone date. Unlinked legacy patches are
  excluded even when no snapshot exists. These guards do not replace the still
  missing complete snapshot/coverage service.
- Replaced invalid PostgreSQL `ADD CONSTRAINT IF NOT EXISTS` syntax with catalog-
  guarded constraint creation. No database was changed; execution of this and all
  preceding migrations remains unverified without the local database.
- Three behavioral regressions were demonstrated failing before the fixes.
  Existing tests/timeouts and the previous review fixes were preserved.

### Recheck evidence and next action

Before-fix independent probes: `docs/benchmarks/v2/phase1-recheck-probes.json`.
They distinguish the fixed app-outbox/past-date cases from the outstanding
concurrency, no-op ingestion and stale/deleted chunk cases. Focused test output:
`docs/benchmarks/v2/phase1-recheck-tests.log`: **16 files, 73 passed, 1 skipped**,
exit 0 (47.81 s). The skip requires local Postgres. This focused run covers the
new indexing/memory/retrieval code, dependency wiring, stale approval/repository
behavior, legacy Ask and receipts, including three added regression tests. The
previous full-suite result is historical; the full room/browser suite was not
repeated for these bounded changes. The migration syntax fix has not been run
against a database.

Server typecheck and lint also passed (exit 0), rerun on 2026-11-28 after the
interrupted verification session: `node node_modules/typescript/bin/tsc --noEmit
-p tsconfig.json` and `node ../../node_modules/eslint/bin/eslint.js src
--max-warnings 0`, from `apps/server`. No tests or assertions were weakened.

Do not start Phase 2. The next unit of work should be **one real end-to-end
approval → outbox → worker → evidence → PostgreSQL query flow**, with restart,
concurrency and isolation tests. Finish that before adding more helper APIs or
declaring the phase complete. Local DB/provider limitations remain legitimate
unverified items, but missing code above is independent of those limitations.

The earlier review below is retained for history; this section is the current
assessment of the submitted completion work.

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
