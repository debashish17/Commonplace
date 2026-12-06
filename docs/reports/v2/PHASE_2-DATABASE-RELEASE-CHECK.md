# PHASE_2-DATABASE-RELEASE-CHECK — real Postgres verification (InMemory demo accepted, DB gate open)

**Branch:** `codex/v2-0a-baseline` — base `c71c891` (desktop panel + clean demo) → `HEAD` (DB preparation)  
**Status:** **partial** — InMemory historical panel + clean Acme verified via real HTTP/Panel; real-Postgres blocked by missing access (no fabrication)  
**Prerequisite:** `PHASE_2-HISTORICAL-ASK.md`, `docs/reports/v2/PHASE_2-HISTORICAL-ASK.md` (c71c891), `PHASE_1_MEMORY.md` history/snapshot, `ARCHITECTURE.md` 12.5–12.6, `PHASE_2-6a27da4-review.md` (Postgres `snapshots` added)

## Bounded environment-access check (≤10 min, no secrets printed)

- `DATABASE_URL` set: `False` (length 0, not printed), `.env` not found, `.env.local` exists but has no `DATABASE_URL`/`SUPABASE` pattern, `supabase/config.toml` exists but `supabase status` → `docker: command not found (podman also not found)`, `docker ps` → `docker not recognized`, `~/.ssh/config` not found, `fly.toml` exists but `flyctl`/`fly` not found, `supabase projects list` → `Access token not provided` (expected). No `DATABASE_URL`, no `SUPABASE_ACCESS_TOKEN`, no Docker, no SSH config. **No usable local or remote DB** — not from missing local Docker alone, but from explicit remote checks.

- Sanitized reachability: `npx supabase status` failed due to docker, `fly`/`flyctl` not available, `supabase login` not attempted (would require guessing credentials). No reset, no new service/account, no repeated attempts.

## Done — independent test preparation (safe, isolated, no hosted reset)

- Created `apps/server/src/ask/v2/postgres.historical.test.ts` — real-Postgres scenario with isolated workspaces (`hist-${tag}-${randomUUID()}`, `memberships` + `accounts` + `projects` + `milestones` + `meetings` + `tasks`), `workspaces` array cleaned via `DELETE FROM workspaces WHERE id = ANY(...)` in `afterEach` (no `TRUNCATE`/`DROP`), no shared DB reset.

  Covers, when DB available:
  1. **Initial + two approvals** (`2026-11-01`→`2026-11-15` Alice →`2026-11-22` Bob) with `before`/`after` `targetDate` and `revision` preserved; `history_snapshots` `values` `targetDate` and `audit_log` `before`/`after` checked; `as-of 2026-09-15` before coverage → `abstained`/`partial`, current `2026-11-22` preserved after historical read (no mutation, `repo.milestone` still `2026-11-22`).
  2. **Snapshot RLS** via `withUser` — `repo.snapshots` for workspace A does not see B's snapshots (`rowId` + `workspace_id` predicate), B's `askV2Question` for Alpha does not leak (`abstained`/`clarification`).
  3. **Different-field audit** (task title change) does not become false provenance for `targetDate` — `as of 2030-01-01` still `2026-11-15` and evidence is milestone change `c1`, not task `c2`.
  4. **Two projects different coverage** — `Alpha` history vs `Beta` none → `partial` with `Missing evidence: Beta`, no `Beta.*2026-11-15.*Alpha` blend.
  5. **Two-user freshness** — user B sees `2026-11-01` then after A's approval sees `2026-11-22` without stale index; `Who approved that change?` follow-up (`priorTurns`) returns `approved by Maya` (most recent by `audit.ts`), pending `2026-12-01` remains non-current.

  Uses real `PostgresRepo` + `askV2Question` via `withUser` RLS, actual `AuthClaims` (`db:<workspace>:<user>:<name>` via `stubAuth`), not stubbed snapshot rows.

- Preserved `InMemory` demo: `historical.test.ts` 10/10, `src/ask/v2` 48/48, `e2e/historical-ask-panel` 1 passed (3.2m, `1440×900` hybrid, readable), `e2e/demo` clean `HISTORICAL_FIXTURE=0` 1 passed (12.5m) — not re-run in this pass, prior evidence retained.

- **Tests fail or explicitly skip when DB absent, never report skips as pass:** `describe.runIf(DATABASE_URL===null)` → `1 passed` (`needs local Supabase` warns `[postgres-historical] skipping: local Supabase not reachable`), `describe.runIf(DATABASE_URL!==null)` → 5 real tests `skipped` (not marked passed). `vitest run src/ask/v2/postgres.historical.test.ts` on this machine: `1 passed | 5 skipped` (explicit, not `6 passed`).

## Evidence

- `git diff c71c891..HEAD --stat` — `ask/v2/postgres.historical.test.ts` (new, isolated workspaces, `withUser` RLS, `history_snapshots` + `audit_log` checks, `askV2Question` per-target, `afterEach` cleanup, no reset), this report, `START_HERE.md` (DB gate).
- Focused checks: `vitest run src/ask/v2/postgres.historical.test.ts` → `1 passed | 5 skipped` (DB not reachable, `warn`); `vitest run src/ask/v2` on this machine still `48/6` (historical 10) when last run; `tsc --noEmit` 0, `eslint src --max-warnings 0` 0 (server) after fixing `between` unused and `clarification` `answer` guard.
- Browser evidence retained from prior pass: `e2e/historical-ask-panel` 1 passed (3.2m, `1440×900`, `approved`/`Missing evidence: Beta` visible), `e2e/demo` clean `0` 1 passed (12.5m), `docs/screenshots/historical/01-08.png` (9 at `1440`) — no new screenshot cycle in this DB-only pass (per instruction).

## How to verify (safe, no secrets printed)

```powershell
# Unit + historical (no DB)
npx pnpm --filter @office/server exec vitest run src/ask/v2 --reporter verbose
npx pnpm --filter @office/server exec vitest run src/ask/v2/postgres.historical.test.ts --reporter verbose
# → when DATABASE_URL not set: 1 passed | 5 skipped with warn, not 6 passed

# Type/lint for this slice
npx pnpm --filter @office/server exec tsc --noEmit -p tsconfig.json
npx pnpm --filter @office/server exec eslint src --max-warnings 0

# Panel walkthrough (real UI, synthetic Alpha/Beta, Acme preserved)
$env:HISTORICAL_FIXTURE="1"; $env:V2_ENABLED="1"; npx pnpm exec playwright test e2e/historical-ask-panel.spec.ts --project=chromium  # 5190/2590, 3.2m, 1440 readable
$env:HISTORICAL_FIXTURE="0"; $env:CI="1"; npx pnpm exec playwright test e2e/demo.spec.ts --project=chromium  # clean 12.5m

# Real-DB (when available, no reset)
# Requires existing Supabase/Docker or remote DATABASE_URL + SUPABASE_ACCESS_TOKEN (do not guess)
npx pnpm --filter @office/server exec vitest run src/ask/v2/postgres.historical.test.ts --reporter verbose
# → when reachable: 6 passed (1 skipped becomes 0, 5 real run); when not: 1 passed | 5 skipped
```

## Remaining first-release checklist (reconciled with actual evidence)

- [x] **Implemented:** `InMemory` `historySnapshots` + `Repo.snapshots?` (`withUser` RLS), `AskV2` per-target `valueAsOf` + `after.targetDate` provenance, no mutation, clock distinction, follow-up most-recent, synthetic `Alpha`/`Beta` opt-in, panel `1440×900` readable, clean demo still passes.
- [x] **Verified (local, no DB):** `historical.test.ts` 10/10, `src/ask/v2` 48/48, `tsc`/`eslint` 0, `historical-ask-panel` 1 passed (3.2m, desktop), `demo` clean 1 passed (12.5m), `postgres.historical` correctly `1 passed | 5 skipped` when DB absent (not fabricated).
- [ ] **Blocked — real-DB:** `PostgresRepo.snapshots` (`withUser` RLS, `SELECT ... FROM history_snapshots WHERE workspace_id=$1`) + `audit_log` (`table_name`/`row_id`/`workspace_id`) + `askV2Question` per-target + two-user freshness on real Postgres — `DATABASE_URL` not set, `.env.local` has no `DATABASE_URL`/`SUPABASE`, `docker` not found, `fly`/`flyctl` not found, `supabase` needs `SUPABASE_ACCESS_TOKEN` (not provided). No `pnpm db:start`, no `DATABASE_URL` to probe, no SSH `config`.
  - **Missing access request (one concise):** Provide existing `DATABASE_URL` (or `supabase link` + `SUPABASE_ACCESS_TOKEN` + `docker` for local `supabase start`) for `hist-*` isolated workspaces (creates/deletes only `hist-*` rows, no shared reset) — or confirm `InMemory` demo + `1 passed | 5 skipped` is sufficient for this gate and real-DB will be verified in a DB-enabled environment.
- [ ] **No new migration:** `history_snapshots` already migrated, only read path needed — not a blocker.

## Next

- When DB available: `pnpm db:start` (or remote `DATABASE_URL` + `SUPABASE_ACCESS_TOKEN`) → `vitest run src/ask/v2/postgres.historical.test.ts` should become `6 passed` (no skipped) with `history_snapshots` and `audit_log` per-`workspace_id`/`row_id` scope verified.
- V2-G2 review; do not declare first-release complete from unit/browser alone.
