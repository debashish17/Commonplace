# Phase 1 cloud verification — 2026-12-02

Work package / gate: V2-G1
Status: partial — existing database/browser checks pass; durable indexing fails.
Reviewed commit: d5400ab (implementation 4e500ea plus migration/test corrections).

## Evidence

- Reconnected to the same Docker cloud sandbox; remote HEAD is d5400ab.
- Recovered completed Chromium demo log from 28 November: 1 passed in 5.0m.
  This exercises two browser contexts, meeting proposals, decisions, receipts,
  cited answers/abstention and reload. Its server uses the deterministic in-memory
  repository on separate ports; it does NOT prove the Postgres indexing pipeline.
- Recovered workspace typecheck and lint logs: both passed, 3/3 tasks each.
- Fresh 2 December Postgres run: 45 passed, 0 failed, 8 skipped:
  `pnpm --filter @office/server exec vitest run postgres.test.ts seed.test.ts meeting-agenda.test.ts integration.test.ts --maxWorkers=2 --reporter=json --outputFile=/tmp/commonplace-db-check.json`
- All eight skips are mutually exclusive "DB unavailable" placeholder tests.
  The real Postgres suites executed, including the corrected all-change-types
  test and stale-field rollback regression. They are not eight missing DB checks.
- Live indexing probe repeated on 2 December: enqueue -> claim -> complete
  leaves status `running`, lease owner `review-worker`; `list(workspace)` returns
  zero rows. Probe uses its own temporary workspace and removes it afterward.
- Cloud logs: `/tmp/commonplace-e2e-demo.log`, `/tmp/commonplace-typecheck.log`,
  `/tmp/commonplace-lint.log`, `/tmp/commonplace-db-check.json`.

## Remaining blockers and next assignment

1. **Finish the durable job lifecycle as one connected task.**
   `apps/server/src/indexing/sql.ts:15` drops workspace ID from mapped jobs;
   `complete` at line 83 consequently filters on an empty workspace. `list` and
   `processedRevision` use a nonexistent `system` member through RLS. `fail`
   lacks workspace and current-lease fencing; `recordProcessed` does nothing.
   Fix the job contract and both backends together: workspace/source identity,
   lease ownership, attempt limits/backoff, durable revision tracking and atomic
   evidence publication. Lost/expired workers must not publish or finish work.
   Add real Postgres tests for completion, restart, expiry/reclaim, cross-workspace
   collisions, late workers and rollback. Passing helper tests is insufficient.
2. **Wire and verify production ingestion.** `deps.ts` supplies a backend, but
   `index.ts` does not start a worker. Connect a bounded worker to startup/shutdown
   under the V2 flag. Test a real approved change -> outbox -> evidence -> SQL
   retrieval flow, including shorter replacements and deleted-source invalidation.
   Preserve authorisation, unchanged operational values, and V2-off behaviour.
3. Recheck historical coverage/snapshot integration and source freshness against
   the remaining Phase 1 brief. This focused cloud verification does not certify
   those requirements. The older review lists risks; inspect current code rather
   than assuming every old finding remains unchanged.

Actual improvements since dec1f28: ingestion callbacks now write documents,
Postgres FTS now exists, approval audits/jobs carry the applied revision, and the
real database startup and approval tests have run. These improvements do not
resolve the live lifecycle failure above. Embedding provider/model/dimension and
vector-index acceptance remain open; no provider spend or semantic-quality claim.

Deviations: none; no broad rerun of already-passing checks. No product code edited
in this verification. No Phase 2 work or deployment.
Files changed outside Owns: none (review/handoff documentation).
Requests: none.
How to verify: use the commands and probe above; confirm no fallback is mistaken
for a real database test. SSH needs a fresh Docker certificate after expiry;
private keys stay under the user's .ssh directory, outside the repository.
Next: delegate the connected indexing repair above; re-evaluate once complete.
