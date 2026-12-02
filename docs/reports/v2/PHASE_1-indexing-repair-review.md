# Review of 0da357c — 2026-12-02

Work package / gate: V2-G1 indexing repair
Status: partial — happy path fixed; lifecycle/invalidation acceptance still fails.

## Verified

- Independently reran SQL/flow/poller suites in the cloud: 11 passed, 3 skipped
  (DB-unavailable placeholders), 3 files, 5.11s. No need to repeat the browser demo.
- Remote checkout still identifies as d5400ab with uploaded modifications. SHA256
  of jobs.ts, sql.ts, poller.ts and memory/postgres.ts matches local 0da357c exactly.
  Preserved the remote working tree; did not reset it or overwrite builder work.
- Job completion now reaches done, memberless service reads work, and startup
  polling/basic approval-to-FTS flow exists. These are real improvements.

## Blocking findings / next connected repair

1. **P1: Fence evidence publication, not just the final status update.**
   `indexing/sql.ts:88` checks owner but not lease expiry; an expired lease with
   no reclaim still completes successfully. `indexing/jobs.ts:270` applies evidence
   and records its revision before checking completion ownership, in separate
   transactions. A reclaimed worker can therefore still publish. Worker IDs are
   process-local counters (`jobs.ts:245`), so separate processes can reuse an owner.
   Use a unique claim token/generation and expiry; atomically validate the current
   lease/source revision, replace evidence, record progress and finish the job.
   Add deterministic overlapping-worker tests, including paused publication,
   expiry without reclaim and restart/owner collisions. A same-owner status check
   after publication is not sufficient.
2. **P1: Deletion is not a durable source fence.** `memory/postgres.ts:69` blocks
   only revisions <= the maximum existing tombstoned chunk. A later revision with
   a new chunk ID inserts live evidence for a deleted source. Deleting a source
   with no chunks leaves no marker. Persist source-level deletion/revision state,
   revalidate authoritative source existence, and serialize replacement/deletion.
   The current MAX-then-DELETE/INSERT sequence has no per-source lock, so sequential
   stale tests do not prove concurrent safety. Test deletion-before-first-index,
   new chunk IDs after deletion and overlapping newer/older publication.
3. **P2: Crash recovery bypasses attempt limits; retries have no backoff.**
   `indexing/sql.ts:69` reclaims expired jobs without checking attempts. Repeated
   crashes reach attempt 6 with max_attempts 3; only explicit fail applies the
   terminal limit. Fail immediately requeues, allowing the drain loop to exhaust
   retries immediately. Apply the limit on claim/reclaim and persist next-attempt
   timing; mirror this in memory. Test repeated crashes and an injected clock.

## Reproduction

Saved diagnostic: `docs/benchmarks/v2/indexing-repair-review-probe.ts`.
Run against disposable sandbox Supabase from repo root:
`pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/indexing-repair-review-probe.ts`
It creates its own workspace and removes only that workspace in finally.
Observed output on the repair:
`{"expiredCompletionAccepted":true,"attemptsAfterCrashReclaims":6,"maxAttempts":3,"liveChunksAfterDeletion":1}`
The probe's crash loop is diagnostic for this revision; replace it with bounded,
asserting regression tests when fixing the claim API (a null claim is then valid).

The three observations are live Postgres results; publication/owner-collision
risks above additionally follow from source inspection, not a claimed race run.
Do not weaken existing tests or mark the repair passed from happy-path coverage.

Deviations: no product fixes; these require a connected transaction/API change,
not an isolated small patch. Phase 2 not started.
Files changed outside Owns: none (review evidence/handoff docs).
Requests: none.
Next: fix these three items as one task; then review once with real concurrency
evidence. Historical coverage and embedding/vector acceptance remain separate
open Phase 1 work. Do not repeat unrelated passing checks without code changes.
