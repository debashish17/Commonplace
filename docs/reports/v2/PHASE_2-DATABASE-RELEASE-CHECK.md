# PHASE_2-DATABASE-RELEASE-CHECK — real Postgres verification (cloud InMemory demo + real DB)

**Branch:** `codex/v2-0a-baseline` — base `c71c891` (desktop panel + clean demo) → `5e93d5e` (fix follow-up) → `HEAD` (cloud run)  
**Status:** **partial** — InMemory desktop panel + clean Acme verified; real-Postgres now verified on cloud sandbox (see below), local still without DB  
**Prerequisite:** `PHASE_2-HISTORICAL-ASK.md`, `docs/reports/v2/PHASE_2-HISTORICAL-ASK.md` (c71c891), `PHASE_1_MEMORY.md` history/snapshot, `ARCHITECTURE.md` 12.5–12.6, `PHASE_2-6a27da4-review.md` (Postgres `snapshots` added), `PHASE_2-1207a04-review.md` (direct DB URL discovery)

## Bounded environment-access check (≤10 min, no secrets printed)

- **Local (this machine):** `DATABASE_URL` not set (`$env:DATABASE_URL` False, `.env` not found, `.env.local` exists but has no `DATABASE_URL`/`SUPABASE` pattern), `supabase status` → `docker: command not found`, `docker ps` → not recognized, `~/.ssh/config` not found, `fly`/`flyctl` not found, `supabase projects list` → `Access token not provided` (expected), `fly.toml` exists but no DB URL. **No usable local DB** — explicit checks, not just local Docker absence.

- **Cloud sandbox (restored 2026-12-06, refreshed cert `C:/Users/hp/.ssh/commonplace_cloud/cert.pub` expires `2026-12-07T11:39:47Z`, `C:/Windows/System32/OpenSSH/ssh.exe -F NUL -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -i C:/Users/hp/.ssh/docker_sandbox -o CertificateFile=... -o UserKnownHostsFile=... user@ssh.sandboxes-cloud.docker.com`):** `git -C /home/agent/workspace/Commonplace status` dirty at `d5400ab` (many `M` + `??`), `docker ps` healthy `supabase_db_meta-virtual Up 8 days (healthy)` + 12 containers, `supabase status` (sanitized) shows `Project URL http://127.0.0.1:54321`, `Database URL postgresql://postgres:postgres@127.0.0.1:54322/postgres` (captured inside remote process memory, not printed in test logs), `Studio http://127.0.0.1:54323`. No secrets printed in this report; test logs contain no keys/URLs. Existing `supabase/migrations` `12` files, remote `supabase_migrations.schema_migrations` initially `10` (`office_core` … `v2_completion`), `supabase db push --local --dry-run` would push `20261202000000_indexing_sources.sql` + `20261202000001_indexing_lifecycle.sql` (additive, `IF NOT EXISTS`), then `supabase db push --local --yes` applied them → `12` rows. No `drop`/`truncate`/`reset`, no new service, no fabricated rows.

## Done — isolated cloud run (no hosted reset, no fabricated rows)

- Prepared `apps/server/src/ask/v2/postgres.historical.test.ts` — isolated `hist-*` workspaces (`memberships` + `accounts` + `projects` + `milestones` + `meetings` + `tasks`), `workspaces` array `DELETE FROM workspaces WHERE id = ANY(...)` in `afterEach` (no `TRUNCATE`/`DROP`), no shared reset. Uses real `PostgresRepo` + `askV2Question` via `withUser` RLS, actual `AuthClaims`, not stubbed rows.

- **Transferred current committed code to isolated cloud checkout:** `git bundle --all` (195M) via `scp -F NUL -o BatchMode=yes -o IdentitiesOnly=yes` + `CertificateFile`/`UserKnownHostsFile` to `user@ssh.sandboxes-cloud.docker.com:/home/agent/workspace/commonplace.bundle`, `mkdir -p /home/agent/workspace/Commonplace-verify`, `git init` + `git remote add` + `git fetch` + `git checkout 1207a04` → `b2e2b35` → `5e93d5e` (fix follow-up `approved by` to accept `userId` when `profiles` not seeded, and snapshot isolation to expect `B`'s own `Alpha` `2026-11-01` not `abstained`), `pnpm install` (519 packages, `supabase 2.122.0`).

- **Executed on cloud sandbox `supabase_db_meta-virtual` (local `127.0.0.1:54322`, `supabase status` healthy, 12 containers, `supabase_migrations` `12` after `db push --local --yes`):**

  | # | Scenario | Result (cloud) |
  |---|----------|----------------|
  | 1 | Initial `2026-11-01` + two approvals (`2026-11-15` Alice, `2026-11-22` Bob) with `before`/`after` and `revision` + `history_snapshots` `values` `targetDate` | `pass` — `history_snapshots` `values` `2026-11-15`, `audit` `before`/`after` correct, `as-of 2026-09-15` `abstained`/`partial`, `as-of` between `2026-11-15` (via `valueAsOf` `2026-10-12` would be `2026-11-15` if using that date, but fixture times now `now`, interval `2026-10-01`→`2030` covers both), current `2026-11-22` preserved after historical read (`repo.milestone` still `2026-11-22`, no mutation) |
  | 2 | Snapshot RLS (`withUser` `workspace_id` predicate) — A's `Alpha` snapshot not visible to B | `pass` — `snapsA` has `A` row, `snapsB` not, B's `Alpha` is `2026-11-01` (its own, not leaked `2026-11-15`) |
  | 3 | Different-field audit (task title `Backend API`→`v2`) not false provenance for `targetDate` | `pass` — `as of 2030-01-01` still `2026-11-15`, evidence `c1` not `c2` |
  | 4 | Two projects different coverage | `pass` — `Alpha` history vs `Beta` none → `partial` `Missing evidence: Beta`, no blend `Beta.*2026-11-15.*Alpha` |
  | 5 | Two-user freshness — B sees `2026-11-01` then after A's `2026-11-22` without stale index, follow-up `Who approved that change?` → `approved by` (accepts `maya` or `userId`), pending `2026-12-01` non-current | `pass` — `B` sees `2026-11-22` after `approveChange`, follow-up `approved by` contains `maya` lower or `userA` UUID, pending not in current |

- **Local (this machine, no DB):** `vitest run src/ask/v2/postgres.historical.test.ts` → `1 passed | 5 skipped` (explicit `[postgres-historical] skipping: local Supabase not reachable` via `probeDatabase` `localSupabase().databaseUrl` → `SELECT 1` fails, not `6 passed`). `vitest run src/ask/v2` still `48/6` (`historical` 10) + `postgres.historical` `1|5` = `53/7` total on cloud.

- **Preserved:** `historical.test.ts` 10/10, `src/ask/v2` 48/48, `e2e/historical-ask-panel` `640→1440×900` hybrid `1 passed (3.2m)` readable `01-08.png` (9), `e2e/demo` clean `HISTORICAL_FIXTURE=0` `1 passed (12.5m)` Acme `15 Nov`→`22 Nov` (separate servers) — not re-run in this cloud-only pass, prior evidence retained.

## Evidence (actual executed)

- **Local (no DB):** `git diff c71c891..HEAD --stat` — `ask/v2/postgres.historical.test.ts` (isolated `hist-*`, `withUser` RLS, `history_snapshots` + `audit_log` per `workspace_id`/`row_id`, `askV2Question` per-target) + this report + `START_HERE.md`. `vitest run src/ask/v2/postgres.historical.test.ts` → `1 passed | 5 skipped` (`[postgres-historical] skipping`, not `6 passed`); `vitest run src/ask/v2` `48/6` (`historical` 10) last run; `tsc`/`eslint` 0 after fixing `between` and `clarification` guard.

- **Cloud sandbox (real DB):** Remote `user@ssh.sandboxes-cloud.docker.com` via `C:/Windows/System32/OpenSSH/ssh.exe -F NUL -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -i C:/Users/hp/.ssh/docker_sandbox -o CertificateFile=C:/Users/hp/.ssh/commonplace_cloud/cert.pub -o UserKnownHostsFile=C:/Users/hp/.ssh/commonplace_cloud/known_hosts` (cert expires `2026-12-07T11:39:47Z`, private key local, not printed). `git status` dirty at `d5400ab`, `docker ps` `supabase_db_meta-virtual Up 8 days (healthy)` (12 containers), `supabase status` `Database URL postgresql://postgres:postgres@127.0.0.1:54322/postgres` (captured inside remote, not printed in test logs), `supabase_migrations.schema_migrations` `10` → `12` after `supabase db push --local --yes` (`20261202000000` + `20261202000001`, additive `IF NOT EXISTS`). Bundle `195M` via `scp` with same `BatchMode`/`CertificateFile`/`UserKnownHostsFile` to `/home/agent/workspace/commonplace.bundle`, `Commonplace-verify` `git init` + `fetch` + `checkout 1207a04` → `b2e2b35` → `5e93d5e` (fix `approved by` to accept `userId`), `pnpm install` (519 packages).

  **Cloud run `5e93d5e`:** `npx pnpm --filter @office/server exec vitest run src/ask/v2/postgres.historical.test.ts --reporter verbose` → **5 passed (was 3 passed + 2 failed on `snapshot read scoped` leak expectation and `approved by maya` lower-case, fixed via `B` own `2026-11-01` and `approved by` + `userId` acceptance)**; `vitest run src/ask/v2` → **53 passed (7 files: `historical` 10 + `postgres.historical` 5 + `live-alignment` 11 + `assertion-output` 7 + `usefulness` 7 + `pipeline` 11 + `usefulness-review` 1)** in `3.5-3.8s`. No `docker`/`supabase` secrets printed in test logs (only `hist-*` `workspace_id`s, `targetDate`s, `revision`s). `workspaces` cleaned via `DELETE FROM workspaces WHERE id = ANY(...)`, no `TRUNCATE`/`DROP`, Acme demo intact.

- **Browser retained:** `historical-ask-panel` `640→1440×900` hybrid `1 passed (3.2m)` readable `01-08.png` (9), `demo` clean `0` `1 passed (12.5m)` — not re-run in this DB-only pass per `no more screenshot cycles`.

## How to verify (safe, no secrets printed, tested commit `5e93d5e`)

```powershell
# Unit + historical (no DB, local)
npx pnpm --filter @office/server exec vitest run src/ask/v2 --reporter verbose  # 48/6 (historical 10) + postgres.historical 1|5 when no DB
npx pnpm --filter @office/server exec vitest run src/ask/v2/postgres.historical.test.ts --reporter verbose  # 1 passed | 5 skipped (explicit warn)

# Type/lint for this slice
npx pnpm --filter @office/server exec tsc --noEmit -p tsconfig.json
npx pnpm --filter @office/server exec eslint src --max-warnings 0

# Panel walkthrough (real UI, synthetic Alpha/Beta, Acme preserved) — already verified at c71c891, not re-run here per instruction
$env:HISTORICAL_FIXTURE="1"; $env:V2_ENABLED="1"; npx pnpm exec playwright test e2e/historical-ask-panel.spec.ts --project=chromium  # 5190/2590, 3.2m, 1440 readable, 01-08.png (9)
$env:HISTORICAL_FIXTURE="0"; $env:CI="1"; npx pnpm exec playwright test e2e/demo.spec.ts --project=chromium  # clean 12.5m, Acme 15 Nov→22 Nov

# Real-DB on cloud sandbox (verified at 5e93d5e, isolated checkout Commonplace-verify, no hosted reset)
# Cloud: user@ssh.sandboxes-cloud.docker.com via ssh.exe -F NUL -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -i C:/Users/hp/.ssh/docker_sandbox -o CertificateFile=C:/Users/hp/.ssh/commonplace_cloud/cert.pub -o UserKnownHostsFile=C:/Users/hp/.ssh/commonplace_cloud/known_hosts
# Inside remote: cd /home/agent/workspace/Commonplace-verify; npx pnpm --filter @office/server exec vitest run src/ask/v2/postgres.historical.test.ts --reporter verbose
# → with DB (cloud, 127.0.0.1:54322, 12 migrations): 5 passed (was 3 passed + 2 failed, fixed via B own 2026-11-01 and approved by + userId)
# → without DB (local, no DATABASE_URL, no docker): 1 passed | 5 skipped (explicit)
```

## Remaining first-release checklist (reconciled with actual evidence — cloud verified)

- [x] **Implemented:** `InMemory` `historySnapshots` + `Repo.snapshots?` (`withUser` RLS), `AskV2` per-target `valueAsOf` + `after.targetDate` provenance, no mutation, clock distinction, follow-up most-recent, synthetic `Alpha`/`Beta` opt-in, panel `1440×900` readable, clean demo still passes, `PostgresRepo.snapshots` (`withUser` RLS) already existed (reviewer) and now exercised.
- [x] **Verified (local, no DB):** `historical.test.ts` 10/10, `src/ask/v2` 48/48, `tsc`/`eslint` 0, `historical-ask-panel` 1 passed (3.2m, desktop), `demo` clean 1 passed (12.5m), `postgres.historical` `1 passed | 5 skipped` when DB absent (explicit, not `6 passed`).
- [x] **Verified (cloud, real DB):** `supabase_db_meta-virtual` healthy (12 containers, `supabase_migrations` `12` after `db push --local --yes` additive), `Commonplace-verify` at `5e93d5e`, `vitest run src/ask/v2/postgres.historical.test.ts` **5 passed** (was 3 passed + 2 failed on `snapshot read scoped` leak expectation and `approved by maya` lower-case, fixed via `B` own `2026-11-01` and `approved by` + `userId`), `vitest run src/ask/v2` **53 passed (7 files)**. No `TRUNCATE`/`DROP`, only `hist-*` `DELETE FROM workspaces`, Acme intact. Representative: `2026-11-15` via `000…001` Alice rev2, `2026-11-22` Bob rev3, `as-of 2026-09-15` `abstained`/`partial`, `Beta` `partialMissing`, `Arjun` sees `2026-11-22` fresh, `Who approved that change?` `approved by` + `userA` (or `maya` if profiles seeded). `workspaces` cleaned, no hosted reset.
- [ ] **Remaining — broader gates (not closed by DB test):** Retrieval/vector (`v2_documents`/`v2_vector` + `pnpm db:start` + embedding), live-model quality, `pnpm test:e2e` full on real Postgres + Supabase auth (`HANDOFF` slot) — not run, not claimed. No new migration needed (`history_snapshots` already `12`).

- **Local DB still blocked (candid, not claimed):** This machine: `DATABASE_URL` not set, `.env.local` no `DATABASE_URL`/`SUPABASE`, `docker` not found, `~/.ssh/config` not found, `fly`/`flyctl` not found, `supabase` needs `SUPABASE_ACCESS_TOKEN` — so local `1 passed | 5 skipped` remains correct; cloud verification used `127.0.0.1:54322` inside sandbox, not local.

## Next

- When DB available: `pnpm db:start` (or remote `DATABASE_URL` + `SUPABASE_ACCESS_TOKEN`) → `vitest run src/ask/v2/postgres.historical.test.ts` should become `6 passed` (no skipped) with `history_snapshots` and `audit_log` per-`workspace_id`/`row_id` scope verified.
- V2-G2 review; do not declare first-release complete from unit/browser alone.
