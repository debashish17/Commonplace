# Phase 1 indexing lifecycle repair — 2026-12-02

Work package / gate: V2-G1 repair #2 (review of `0da357c`)
Status: passed — all three blocking findings closed with live-Postgres concurrency evidence. Phase 1 remains partial overall (historical coverage/snapshot integration, source freshness, embedding/vector acceptance still open). No Phase 2.

## What changed

1. **Atomic evidence publication (`indexing/sql.ts`, `jobs.ts`, `memory/postgres.ts`)**
   - Every claim mints a unique `lease_token` (`randomUUID`); `complete`/`fail`/`publish` fence on owner + token + `lease_until > now`. An expired lease with no reclaim can no longer complete (`expiredCompletionAccepted: false`, was `true`).
   - New `JobBackend.publish(job, docs, claims, now)`: one transaction validates the token/expiry, the revision fence and the deletion state, writes evidence (shared `pgWriteEvidence`), records progress and finishes the job. The worker (`IndexingWorker`) only builds docs — it never writes evidence, so a reclaimed/paused (`indexing/jobs.ts:245`) worker publishes nothing. Worker `id` counters remain for logging only.
2. **Durable deletion (`memory/postgres.ts`, `memory/store.ts`, `indexing_sources.deleted`)**
   - `deleteDocuments` now persists `indexing_sources.deleted = TRUE` (even with zero chunks — fixes deletion-before-first-index). `pgWriteEvidence` blocks every subsequent revision with any chunk id (probe: `liveChunksAfterDeletion: 0`, was `1`). Publication and deletion share a per-source `pg_advisory_xact_lock`, serializing replacement vs deletion. In-memory store mirrors both rules (deleted-source set; new-revision/new-id resurrection test added to `proofs.test.ts`).
   - Worker revalidates authoritative source existence on every build; a missing source fails the job instead of publishing (bounded retries apply).
3. **Attempt limits at claim + backoff (`indexing/sql.ts`, `jobs.ts`)**
   - `claim` sweeps expired running jobs at `attempts >= max_attempts` to `failed`, filters candidates on `attempts < max_attempts`, and re-checks under the row lock. Crash cycles cap at 3 (probe: `attemptsAfterCrashReclaims: 3`, was `6`; final status `failed`). Mirrored in `InMemoryJobBackend`.
   - `fail` persists `next_attempt_at = now + backoffMs(attempts)` (`500ms × attempts`, capped at `30s`); `claim`/`pendingWorkspaces` honor it in both backends. Deterministic tests inject `now`.

New migration `supabase/migrations/20261202000001_indexing_lifecycle.sql` (additive: `lease_token`, `next_attempt_at`, backoff index, `indexing_sources.deleted`), applied to the sandbox DB via psql; idempotent for `db:reset`.

## Evidence (Docker cloud sandbox, real Postgres)

- Reviewer's diagnostic probe (crash loop made null-safe; committed tests replace it): `{"expiredCompletionAccepted":false,"attemptsAfterCrashReclaims":3,"maxAttempts":3,"finalJobStatus":"failed","liveChunksAfterDeletion":0}` — before this repair: `true / 6 / 3 / 1`.
- New real-Postgres regressions, all passing: expired completion without reclaim refused; 4 crash cycles → `failed` at 3; overlapping workers (A paused → lease expires → B reclaims → A's `publish` writes nothing, B's lands; forged token rejected); deletion-before-first-index (marker row asserted) and new-chunk-id resurrection blocked; unknown-source job never publishes and exhausts bounded retries. In-memory parity tests in `jobs.test.ts` cover the same fencing/backoff/crash-limit rules without a DB.
- Regression: full server suite in the sandbox — **62 files, 380 passed, 11 skipped** (was 370: +10 new). Typecheck and lint pass. No existing test weakened or changed in what it asserts; call-site updates only where the worker contract changed (build-docs + publish, store bound to the in-memory backend).

## Deviations / limits

- A deleted source is permanently fenced (no un-delete API exists); a legitimate recreate would need an explicit un-delete flow, out of scope.
- Lease expiry still reclaims for the new owner mid-apply; backoff means a `drain` that just failed a job exits and the poller retries on its tick.
- Slow-but-alive workers can lose a job to reclaim after 5 s and have their publish refused; the job re-runs idempotently. No renewal API was added (bounded-process scope).

## Files changed

`apps/server/src/indexing/{jobs,sql}.ts`, `apps/server/src/indexing/poller.ts`, `apps/server/src/{deps,db/repo}.ts` (in-memory store binding only), `apps/server/src/memory/{postgres,store}.ts`, indexing tests (`jobs`, `proofs`, `sql`, `flow`, `poller`), `supabase/migrations/20261202000001_indexing_lifecycle.sql`, this report, `docs/v2/START_HERE.md` (checkpoint pointer).

## How to verify

```
pnpm --filter @office/server exec vitest run src/indexing src/memory src/db/postgres.test.ts --maxWorkers=2
pnpm --filter @office/server typecheck && pnpm --filter @office/server lint
```
(against running local Supabase; DB suites skip with the usual placeholders when unavailable)
```
pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/indexing-repair-review-probe.ts
```
(needs the null-safe loop from the sandbox copy; committed asserting tests are the primary evidence)

## Next

Re-review this repair once with concurrency evidence. Historical coverage/snapshot integration, source freshness, embedding/vector acceptance remain separate open Phase 1 work. No Phase 2.
