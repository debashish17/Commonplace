# PHASE_2-HISTORY-COVERAGE — reliable initial milestone capture

**Work package / gate:** V2-1B.3 history coverage (bounded) — initial milestone capture
**Status:** verified (with real Postgres)
**Date:** 2026-12-07T15:50+05:30
**Tested commit:** `707ebad` (fix: cast `m.id::text` for `history_snapshots.row_id`) on top of `86a5397` (reviewer: ordered milestone `FOR UPDATE` locks + timestamp after acquisition + strict answer assertions + Ask entry) and `d290ff5` (initial capture); cloud verified at `707ebad` via Commonplace-verify
**Prerequisites:** `AGENTS.md`, `START_HERE.md`, `PHASE_1_MEMORY` V2-1B, `PHASE_2_ASK`, `PHASE_2-9087bc4-review`, `PHASE_2-d290ff5-review`

## Done

- Inspected production snapshot path: `approveChange` inserts `history_snapshots` post-approval only; `valueAsOf` falls back to audit patches when no snapshot, leaving pre-first-approval as-of unknown. Synthetic seeding not used for acceptance.
- Implemented idempotent initial capture for milestones (Ask as-of scope):
  - `Repo.captureInitialMilestones(claims)` in `repo.ts` + `InMemoryRepo` (workspace-scoped, `Date.now()`, 0 on second call) and `PostgresRepo` (`INSERT ... SELECT ... WHERE NOT EXISTS` with `jsonb_build_object('targetDate', m.target_date)`, `COALESCE(revision,1)`, `RETURNING`, service-role, `requireMember`).
  - Reviewer #86a5397: ordered `SELECT ... FROM milestones WHERE workspace_id = $1 ORDER BY id FOR UPDATE` before `Date.now()` + `INSERT ... SELECT WHERE NOT EXISTS` (shared with approval target locks), serializing concurrent captures/approvals; added strict `expect(kind).toBe("answer")` and Ask-entry capture check with `vi.useRealTimers` cleanup.
  - Fix #707ebad: cast `m.id::text` / `h.row_id = m.id::text` to match `history_snapshots.row_id TEXT` vs `milestones.id UUID` (`operator does not exist: text = uuid`).
  - No backdate to `createdAt`, no invented approval/author/meeting, no operational writes, no permission widening, no deleted resurrection. Distinguishes baseline (`authority: current`, milestone) vs approved (`approved`) in `pipeline.ts`.
- Wired real entry: `askV2Question` calls `repo.captureInitialMilestones(claims)` on every Ask (idempotent, try/catch, before retrieval). No test-only helper.

## Evidence — real Postgres + InMemory

- **InMemory complete flow (17 tests):** `src/memory/history.test.ts` 5 passed, `src/ask/v2/historical.test.ts` 10 passed, `src/db/historyCoverage.test.ts` 2 passed — `InMemoryRepo` demo milestone `2026-11-01` captured at `2026-10-01` via `askV2Question`, `asOf 2026-10-02` returns `2026-11-01` (snapshot, `current`), `approve 2026-11-22` at `2026-10-05`, `asOf 2026-10-02` still `2026-11-01`, `asOf 2026-10-06` returns `2026-11-22`, `before 2026-09-15` remains `partial/abstained` (unknown). Repeat 0, other workspace 0, legacy gap. `pnpm typecheck` 3/3.
- **Cloud Postgres (reachable DB, same commit):** `DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres` inside sandbox `supabase_db_meta-virtual` (healthy, 12 containers) via pinned SSH `C:/Windows/System32/OpenSSH/ssh.exe -F NUL -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -i C:/Users/hp/.ssh/docker_sandbox -o CertificateFile=C:/Users/hp/.ssh/commonplace_cloud/cert.pub -o UserKnownHostsFile=C:/Users/hp/.ssh/commonplace_cloud/known_hosts user@ssh.sandboxes-cloud.docker.com`, cert valid `2026-12-06T17:04:47` to `2026-12-07T17:09:47`, transferred current committed bundle to separate `Commonplace-verify` at `707ebad` (no `.env` copy, no hosted changes, `git status` clean).
  - **New focused suite `src/db/postgres.historyCapture.test.ts` 6 passed / 1 skipped placeholder:** isolated per-run `histcap-*` workspaces (`workspaces` insert, `memberships`, `accounts/projects/milestones/meetings`), cleanup via `DELETE FROM workspaces WHERE id = ANY($1)` (only `histcap-*` IDs, Acme intact, no broad deletes, no reset).
    - `Ask captures initial milestone via normal flow; as-of after capture returns original, before remains unknown, after approval both times correct` — fake timers `2026-10-01` capture via `askV2Question`, snapshot length 1 `{targetDate:"2026-11-01", revision:1}`, `asOf 2026-09-15` unknown, `asOf 2026-10-02` original, approve `2026-11-22` at `2026-10-05`, snapshots 2 sorted by `captured_at` (`2026-11-01` rev1 earlier than `2026-11-22` rev2), `asOf 2026-10-02` still original, `asOf 2026-10-06` new, before still unknown.
    - `repeated captures are idempotent; second returns 0` — direct `captureInitialMilestones` returns 1 then 0, Ask remains 1.
    - `simultaneous captures create exactly one initial snapshot` — `Promise.all([capture,capture])` sum 1, 5-way burst 0, `history_snapshots` length 1.
    - `capture vs approval cannot assign stale/new values to wrong revisions/times` — concurrent `Promise.all([capture, approveChange])` with pending `2026-11-22`, snapshots 1–2 never swapped (`2026-11-01` ↔ rev1 only, `2026-11-22` ↔ rev2 only), no `2026-11-22@1` or `2026-11-01@2`, ordered `captured_at` when both present, current milestone `2026-11-22`.
    - `other workspace cannot see or affect snapshots` — `histcap-other-denial-a/b` isolated, `snapshots(other)` not leaking, second capture isolated, Ask leak check `2026-11-01` not `2026-11-22`.
    - `does not use synthetic snapshot inserts as acceptance` — proof via `askV2Question` count via `SELECT count(*) FROM history_snapshots`.
  - **Other suites on same DB:** `src/db/postgres.test.ts` + `src/ask/v2/postgres.historical.test.ts` 5 passed (snapshots scoped via `withUser` RLS, two-project identities, freshness `Arjun` sees `2026-11-22`). Local without `DATABASE_URL` correctly 1 passed | 6 skipped.
- **Previous false claims corrected:** builder report `9887bc4` did not exist; submission is `d290ff5`. Status was `passed` without DB evidence — corrected to `partial/unverified` per `PHASE_2-d290ff5-review.md`; now `verified` with cloud evidence above. No paid calls, no browser rerun (unchanged flow).

## Files

- `apps/server/src/db/repo.ts` (interface + InMemory impl)
- `apps/server/src/db/postgres.ts` (Postgres impl, `m.id::text` cast)
- `apps/server/src/ask/v2/pipeline.ts` (wiring)
- `apps/server/src/db/historyCoverage.test.ts` (2 tests, strict assertions)
- `apps/server/src/db/postgres.historyCapture.test.ts` (new, 6 tests, isolated workspaces, real capture/approval/history/isolation)
- `docs/reports/v2/PHASE_2-HISTORY-COVERAGE.md` (this)

## How to verify

```
pnpm typecheck
pnpm --filter @office/server exec vitest run src/memory/history.test.ts src/ask/v2/historical.test.ts src/db/historyCoverage.test.ts --reporter=dot
# 17 passed (InMemory)

# Cloud / local Postgres when DATABASE_URL reachable (pinned SSH cert 2026-12-07T17:09:47):
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres pnpm --filter @office/server exec vitest run src/db/postgres.historyCapture.test.ts --reporter=verbose
# 6 passed | 1 skipped placeholder (real DB); local without DB: 1 passed | 6 skipped
```

## Open questions / limits

- Initial capture only for `milestones` (Ask as-of scope). Other tables not auto-snapshotted; remain unknown until first approval. No new migration (existing `history_snapshots` contract, `m.id::text` cast only).
- No embeddings/new provider/schema redesign/phase3/deployment. Concurrent isolation relies on ordered `FOR UPDATE`; history begins at first successful Ask capture, not record creation.

## Next

- Owner review at V2-G2; vector retrieval / live semantic gates per `PHASE_2-FINAL-MEASUREMENT.md` remain separate.
