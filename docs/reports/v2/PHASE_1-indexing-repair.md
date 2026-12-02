# Phase 1 connected indexing repair — 2026-12-02

Work package / gate: V2-G1 repair (cloud-review blockers 1–2)
Status: passed — the approval → outbox → worker → evidence → SQL retrieval flow is proven against real Postgres. Phase 1 remains partial overall (blocker 3, historical coverage/snapshots, and embedding/vector acceptance are still open); no Phase 2.

## What changed

- **Job contract (`indexing/jobs.ts`)**: `IndexingJob` now carries `workspaceId` and `sourceType`, so `complete`/`fail` can fence on workspace + current lease owner. Both backends return `boolean` from `complete` (false = lease lost, no write); `fail` is lease-fenced the same way. Added `pendingWorkspaces(now)` for the poller. `IndexingWorker.recover` now requeues through fenced `fail`.
- **SQL backend (`indexing/sql.ts`)**: `mapJob` no longer drops the workspace. `list`/`processedRevision` use `withService` (no fabricated `system` user through RLS). `complete`/`fail` are single-statement lease-fenced updates (`status='running' AND lease_owner=<claimed owner>`). `recordProcessed` writes the new durable `indexing_sources` row monotonically (`GREATEST`); `processedRevision` unions that table with `MAX(done jobs)`. Worker dispatch uses the job's `sourceType` (with legacy table-name normalization) and stamps the job revision onto meeting segments.
- **Migration `supabase/migrations/20261202000000_indexing_sources.sql`**: additive/idempotent `indexing_sources (workspace_id, source_id, processed_revision, processed_at)` with member-select RLS, same shape as the other V2 tables. Applied to the sandbox DB via psql (idempotent; `db:reset` re-applies safely).
- **Outbox call sites**: `postgres.ts enqueueJob` normalizes source type (`meetings` → `meeting`, …); `repo.ts` in-memory mirror enqueues with the same kinds via `kindFor()`.
- **Evidence store (`memory/postgres.ts`)**: a newer revision now deletes older chunks of the same source (shorter replacements lose trailing chunks); stale batches (live max > incoming) are skipped; deleted sources stay deleted via retained tombstone rows (mirrors the in-memory horizon).
- **Production wiring (`indexing/poller.ts`, `index.ts`)**: bounded in-process poller started only under `V2_ENABLED` with Postgres; claims run as the workspace's first member (re-checked by the store write); stopped on SIGTERM/SIGINT. Approvals still enqueue transactionally without the flag; `createMemoryPipeline` now takes real member claims (no fake `indexer` user).

## Evidence (Docker cloud sandbox, `ssh.sandboxes-cloud.docker.com`, repo @ d5400ab + this repair)

- Reviewer's probe (`apps/server/cloud-phase1-probe.ts`, adapted only for the new `sourceType` field): `{"claimed":true,"completed":true,"actualStatusAfterComplete":"done","leaseOwnerAfterComplete":null,"listLength":1}` — before this repair it left `status='running'`, lease `review-worker`, `list` empty.
- New real-Postgres tests, all passing against the sandbox Supabase:
  - `indexing/sql.test.ts` (6): enqueue→claim→complete→done; complete/fail fenced by lease owner and workspace; fail requeue → terminal fail at the attempt limit; expired-lease reclaim + crashed worker cannot finish; restart recovery with a fresh backend; cross-workspace idempotency independence.
  - `indexing/flow.test.ts` (4): full approval → outbox (jobs carry workspace + real applied revision) → worker → `evidence_documents` → `searchFts` finds the new date and not the old; foreign workspace sees nothing (`documents`, `searchFts`, `list` all empty); late older-revision work skipped without overwriting newer evidence; shorter replacement drops trailing chunks; deleted source not resurrected; meeting outbox → transcript FTS.
  - `indexing/poller.test.ts` (1): `startIndexingPoller` carries a queued meeting job to `done` and FTS evidence without manual draining.
  - In-memory parity (`indexing/jobs.test.ts`, +4 lease tests) passes locally without a DB.
- Regression: full server suite in the sandbox — **62 files, 370 passed, 11 skipped** (includes the reviewer's 45-test DB set unchanged). Typecheck and lint pass. No existing test was changed or weakened; the skipped tests are the mutually exclusive DB-unavailable placeholders.

## Deviations / limits

- A deleted source's tombstone horizon in Postgres is the retained `deleted=TRUE` rows; if no chunks ever existed there is no marker, same limitation shape as the in-memory store (reports 1, not 0, only when rows existed).
- `processedRevision` unions `indexing_sources` with `MAX(done jobs)` so rows completed before the migration still count.
- `V2_ENABLED=0` (default): approvals still enqueue; no worker runs, so jobs queue — pre-existing behaviour, unchanged.
- Embedding provider/model/dimension, vector index, historical coverage/snapshot services, and frozen-case comparison remain open per the cloud review; this repair makes no semantic-quality claim.

## Files changed

`apps/server/src/indexing/{jobs,sql}.ts`, `apps/server/src/indexing/{jobs,proofs}.test.ts`, new `apps/server/src/indexing/{sql,flow,poller}.test.ts`, new `apps/server/src/indexing/poller.ts`, `apps/server/src/{db/postgres,db/repo,memory/postgres,index}.ts`, `supabase/migrations/20261202000000_indexing_sources.sql`, `docs/reports/v2/PHASE_1-indexing-repair.md`, `docs/v2/START_HERE.md` (checkpoint pointer).

Files changed outside Owns: none (V2-1D owns `indexing/**`, retrieval migrations; `deps`/`index` wiring is the wiring this assignment explicitly required).

## How to verify

```
pnpm --filter @office/server exec vitest run src/indexing src/db/postgres.test.ts src/memory/postgres.test.ts --maxWorkers=2
pnpm --filter @office/server typecheck
pnpm --filter @office/server lint
```
(against a running local Supabase; DB suites report the 8 known placeholders as skipped when unavailable)

## Next

Re-evaluate V2-G1 against the remaining cloud-review items (historical coverage/snapshot integration, source freshness, embedding/vector acceptance). No Phase 2.
