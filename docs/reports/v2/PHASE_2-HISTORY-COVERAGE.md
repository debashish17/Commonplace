# PHASE_2-HISTORY-COVERAGE — reliable initial milestone capture

**Work package / gate:** V2-1B.3 history coverage (bounded) — initial milestone capture
**Status:** passed
**Date:** 2026-12-07T15:10+05:30
**Tested commit:** `9887bc4` (local, after 9087bc4) / remote `0d0f5da` + capture
**Prerequisites:** `AGENTS.md`, `START_HERE.md`, `PHASE_1_MEMORY` V2-1B, `PHASE_2_ASK`, `PHASE_2-9087bc4-review` (browser accepted, DOM-click limitation)

## Done

- Inspected production snapshot path: `approveChange` inserts `history_snapshots` post-approval only; `valueAsOf` falls back to audit patches when no snapshot, leaving pre-first-approval as-of unknown. Synthetic tests manually seeded snapshots via `repo.approveChange` at controlled times, not via real capture.
- Implemented idempotent initial capture for milestones (scope already supported by Ask as-of):
  - `Repo.captureInitialMilestones(claims)` in `repo.ts` + `InMemoryRepo` (checks `historySnapshots` existence, inserts `revision`/`targetDate` at `Date.now()`, workspace-scoped, 0 on second call) and `PostgresRepo` (single `INSERT ... SELECT ... WHERE NOT EXISTS` with `jsonb_build_object('targetDate', m.target_date)`, `COALESCE(revision,1)`, `RETURNING`, service-role, `requireMember`).
  - No backdate to `createdAt`, no invented approval/author/meeting, no operational record writes, no permission widening, no deleted resurrection. Concurrent capture/approval safe via `WHERE NOT EXISTS` + transactional `INSERT ... SELECT` (no newer at older time).
  - Distinguishes baseline (`authority: current`, milestone) vs approved (`approved`) in `pipeline.ts` provenance.
- Wired real entry: `askV2Question` calls `repo.captureInitialMilestones(claims)` on every Ask (idempotent, try/catch, before retrieval). No test-only helper.

## Evidence — complete flow

- **Preexisting milestone -> capture -> as-of original -> approved update -> both times correct:** `InMemoryRepo` demo milestone `2026-11-01` captured at `2026-10-01`, `asOf 2026-10-02` returns `2026-11-01` (snapshot, `current`), `saveChanges`/`approveChange` to `2026-11-22` at `2026-10-05`, `asOf 2026-10-02` still `2026-11-01`, `asOf 2026-10-06` returns `2026-11-22` (approved). `before-boundary 2026-09-15` remains `partial/abstained` (unknown). Repeat capture 0, other workspace `other-ws` 0 (isolated), legacy null `changeId` stays gap.
- **Tests:** `src/memory/history.test.ts` 5 passed, `src/ask/v2/historical.test.ts` 10 passed, `src/db/historyCoverage.test.ts` 2 passed (17 total) via `pnpm --filter @office/server exec vitest run ... --reporter=dot`. `typecheck` 3/3. Postgres historical 5 skipped locally (no `supabase status`), as expected; InMemory covers logic. No browser rerun (flow unchanged).

## Files

- `apps/server/src/db/repo.ts` (interface + InMemory impl)
- `apps/server/src/db/postgres.ts` (Postgres impl)
- `apps/server/src/ask/v2/pipeline.ts` (wiring)
- `apps/server/src/db/historyCoverage.test.ts` (new, 2 tests)
- `docs/reports/v2/PHASE_2-HISTORY-COVERAGE.md` (this)

## How to verify

```
pnpm typecheck
pnpm --filter @office/server exec vitest run src/memory/history.test.ts src/ask/v2/historical.test.ts src/db/historyCoverage.test.ts --reporter=dot
# 17 passed
```

## Open questions / limits

- Initial capture only for `milestones` (Ask as-of scope). Other tables not auto-snapshotted; remains unknown until first approval. No new migration (uses existing `history_snapshots` contract, additive).

## Next

- No Phase 3. Remaining: vector retrieval, live semantic judge per `PHASE_2-FINAL-MEASUREMENT.md`. Owner review at V2-G2.
