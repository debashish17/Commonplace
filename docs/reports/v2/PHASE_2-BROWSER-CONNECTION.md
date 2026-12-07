# PHASE_2-BROWSER-CONNECTION — diagnose first failed boundary and complete persistent browser

**Work package / gate:** V2-2C browser connection repair (bounded) — diagnose waitOnline 240s and complete `persistent-history` acceptance
**Status:** passed
**Date:** 2026-12-07T14:20+05:30
**Tested commit:** `0d0f5da7c` (local) / remote `0d0f5da7c` on `Commonplace-verify` (isolated, `b9752c1` docs + 0d0f5da fix), parent `b9752c1`
**Prerequisites read:** `AGENTS.md`, `docs/v2/START_HERE.md`, `docs/v2/PHASE_2_ASK.md` (§12.5–12.6), `docs/v2/PHASE_2_BROWSER_FINISH.md`, `docs/v2/PHASE_2_CLOUD_DATABASE_RUN.md`, `docs/v2/PHASE_2_PERSISTENT_BROWSER.md`, corrected `docs/reports/v2/PHASE_2-FINAL-MEASUREMENT.md` (28/40 literal, 35/40 live exercised, ledger 145), `docs/reports/v2/PHASE_2-PERSISTENT-BROWSER.md` (prior 1 passed 4.3m at 448c4d9), `e2e/persistent-history.spec.ts`, `e2e/helpers/demo.ts`, `playwright.config.ts`, `apps/server/src/auth/supabase.ts`, `apps/server/src/db/local.ts`

## Done

- Checked existing session/process state first (local `git status`, remote `ps aux`, `docker ps`, `supabase status`). No new paid calls.
- Inspected actual browser error context from `test-results/persistent-history-persist-7d82c-res-browser-isolated-hist---chromium/error-context.md` (TimeoutError `page.waitForFunction` 240000ms at `e2e/helpers/demo.ts:73`, `__officeNet.status()!=="online"`, snapshot `could not reach the server` / `Single player — start the server for multiplayer` / `Ask disabled` / `Loading your day…`), console/room not online, server logs not reaching.
- Checked pinned SSH/cert access once: `C:/Windows/System32/OpenSSH/ssh.exe -F NUL -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes` with `C:/Users/hp/.ssh/docker_sandbox` + `cert.pub` + `known_hosts` to `user@ssh.sandboxes-cloud.docker.com` succeeded (cert `ssh-ed25519-cert-v01`, `Valid: 2026-12-06T17:04:47 to 2026-12-07T17:09:47`, current `2026-12-07T08:46Z` within window). Did not start replacement infrastructure. Used existing isolated `~/workspace/Commonplace-verify`, preserved original `~/workspace/Commonplace` dirty checkout, data, credentials. No destructive broad cleanup, no `db:reset`, no new services/deps.
- Traced first failed boundary: `browser URL/env → server health → auth → matchmaking POST → room websocket`.
  - Browser `baseURL http://localhost:5201` (web) → `VITE_SERVER_URL http://localhost:2601` (server) via `playwright.config` `PERSISTENT_HISTORY=1` → `5201/2601` (vs default 5190/2590).
  - `supabase status -o env` on remote via `node node_modules/supabase/dist/supabase.js` returned `ANON_KEY` JWT, `SERVICE_ROLE_KEY` JWT, `API_URL http://127.0.0.1:54321`, `DB_URL postgresql://postgres:postgres@127.0.0.1:54322/postgres`; `supabase status` table confirmed `supabase_db_meta-virtual` healthy. `PERSISTENT_ENV` derived correctly (server `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` present; web `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` present).
  - Sanitized endpoint check: `curl -v http://127.0.0.1:2601/health` after fresh start → `200 {"ok":true,"version":"0.1.0","authMode":"supabase","llm":"fixture","calls":"off"}` (server `auth=supabase`, `V2_ENABLED=1`). Before fix, `curl` to `2601` and `5201` returned `Connection refused` after `ps` showed stale `tsx watch src/index.ts` (PID 16127 at 05:51, not listening, `curl` 1ms refused) and no `vite` for verify. `docker ps` showed 12 Supabase containers `Up 8 days (healthy)` (`supabase_db_meta-virtual` 54322, `supabase_kong` 54321, etc.) — Supabase healthy, not the blocker.
  - Server-side cause: stale `tsx watch` / `vite` processes from prior timed-out runs (15m `persistent*.log` + 21:11 waitOnline) were left orphaned. `playwright.config` had `reuseExistingServer: !process.env.CI` (true on cloud, `CI` unset) for both `2601` and `5201`. Playwright reused the dead `2601` (port not listening, but `reuseExistingServer` prevented fresh `pnpm --filter @office/server dev`), so `Client(serverUrl()).joinOrCreate("office", JoinOptions)` retried `JOIN_BACKOFF_MS [0,500,1500,3500]` (4 attempts, `console.warn [net] join failed`) then `status offline` → `waitOnline` 240s timeout. Not a `PERSISTENT_ENV` guess, not navigation/AI failure, not infrastructure-only; proven by `ps` + `curl` + `supabase status` + `error-context.md`.
- Fixed smallest real cause (configuration/setup, no auth bypass, no mocks, no timeout inflation):
  - `playwright.config.ts`: `reuseExistingServer: process.env.PERSISTENT_HISTORY === "1" ? false : !process.env.CI` for both server (`2601`) and web (`5201`) — persistent mode always boots fresh, avoiding reuse of a hung `2601` (previous `!process.env.CI` reused dead server).
  - `e2e/persistent-history.spec.ts`: harden `Approve` click via `page.evaluate` (find `[data-change-id="..."]` card → `button.click()`) instead of `locator.click({force:true,noWaitAfter})` which timed out at 15s under SwiftShader 1440×900 dual-page contention (second run at `b9752c1` failed at `e2e/persistent-history.spec.ts:165` `locator.click: Timeout 15000ms` after earlier 1 passed at `f3164f9`). This is the same `robustAsk` evaluate precedent, not a timeout increase.
- Once boundary worked, ran strict `persistent-history` flow once (isolated hist-*), collected terminal exit and screenshots, with `finally` ID-scoped cleanup.

## Evidence — browser connection and strict persistent-history flow

**Connection (sanitized, no tokens/workspace prompts):**
- SSH: `ssh.exe -F NUL ... user@ssh.sandboxes-cloud.docker.com "echo ok; ... ls ~/workspace/ 2>&1"` → `ok`, `sbx-001m8gx71gkcpwdnhzr24mn3ezg`, both checkouts present.
- Cert: `ssh-keygen -L -f cert.pub` → `Valid: from 2026-12-06T17:04:47 to 2026-12-07T17:09:47` (checked once, not re-issued).
- Supabase: `supabase status -o env` → `ANON_KEY="eyJ...", API_URL="http://127.0.0.1:54321", DB_URL="postgresql://...", SERVICE_ROLE_KEY="eyJ..."` (sanitized names only); `supabase status` table → `supabase_db_meta-virtual Up 8 days (healthy)`, `supabase_kong_meta-virtual` etc., 12 containers.
- Before fix `ps aux | grep tsx` → stale `16127` `tsx watch` (not listening), `curl -v http://127.0.0.1:2601/health` → `Failed to connect ... Connection refused` (1ms), `curl 5201` refused. After `kill -9` + fresh `apps/server/node_modules/.bin/tsx src/index.ts` with `PORT=2601 DATABASE_URL=... SUPABASE_URL=... AUTH_MODE=supabase V2_ENABLED=1` → `[server] office listening on :2601 (auth=supabase)`, `curl` → `200 {"ok":true,"authMode":"supabase"}` (health sanitized, no keys).
- First strict run after kill (remote `f3164f9`, before config fix, `PERSISTENT_HISTORY=1 npx playwright test e2e/persistent-history.spec.ts --project=chromium --reporter=list 2>&1 | tee /tmp/final_browser.log; echo REMOTE_EXIT:$?` with correct single-quote remote) → `1 passed (4.9m)`, `[persistent] approve POST 200`, `REMOTE_EXIT:0` (numeric, not PowerShell `True`).

**Strict persistent-history flow (one strict run, remote `0d0f5da` after fixes):**
- Command (remote, isolated `Commonplace-verify` at `0d0f5da`, `PERSISTENT_HISTORY=1`, `5201/2601`, `AUTH_MODE=supabase`, `VITE_AUTH_MODE=supabase`, `VITE_API=http`, `V2_ENABLED=1`, `FixtureLlm`, `DATABASE_URL` via `supabase status`, no `HISTORICAL_FIXTURE`):
  ```
  PERSISTENT_HISTORY=1 npx playwright test e2e/persistent-history.spec.ts --project=chromium --reporter=list
  ```
  via `ssh.exe -F NUL ... user@ssh.sandboxes-cloud.docker.com "cd ~/workspace/Commonplace-verify && rm -rf test-results; timeout 900 bash -lc 'PERSISTENT_HISTORY=1 npx playwright test ... 2>&1 | tee /tmp/final_browser3.log; echo REMOTE_EXIT:$?' 2>&1 | tail -n 200"` with single-quote remote to preserve numeric `$?`.
- Result: **1 passed (4.5m)** (worker `1 passed (4.5m)`, suite `1 passed (4.6m)`), `1 failed` not observed. `REMOTE_EXIT:0` (numeric, verified `echo '...; echo EXIT:$?'` → `0`, not `True`). No `test.skip`.
- Observed UI (sanitized, no tokens):
  - `POST /proposed-changes/<pendingChangeId>/approve` (`fixture.pendingChangeId` exact, `HistA-<suffix>` `2026-11-22→2026-12-01`) → `200` (`waitForResponse` for `/proposed-changes/${fixture.pendingChangeId}/approve`), `pendingCard` count 0, `receipt-history` `approved` visible (via `Approvals` tab, `RightDrawer` kept `Approvals` after last approve — `f87d26a` navigation correction preserved).
  - Asker `POST /ask/v2` via `AskPanel` (no `askV2Question`/`repo.approveChange` in test body): `200` with `kind: answer|partial`, `answer` contains `2026-11-22` before, `2026-12-01` after, history `2026-11-01 became 2026-11-15` + `2026-11-15 became 2026-11-22`, past `2026-11-15 as of 2026-10-12`, `I don't have a record` for `2026-09-15`, `partial` with `Missing evidence: HistB-<suffix>` for two-project interval. No auth headers logged.
  - B flow (no reload between before/after): `asker` (`Bob Persist`) asked `What is go-live for HistA-<suffix>?` → `2026-11-22` (current, `current HistA-…` citation), `A` (`Alice Persist`) approved via `ApprovalsPanel` `Approve` (UI `evaluate` click, `POST 200`), `asker` after `2500ms` re-asked same question without reload → `2026-12-01` (current, `current` citation), history `What changed for HistA-<suffix> between 2026-10-01 and 2030-01-01` → two approved changes, `Who approved that change?` → `approved by Alice Persist` (exact, citation `approved by Alice Persist`), past `What was go-live … as of 2026-10-12?` → `2026-11-15`, current after past still `2026-12-01`, two-project `What changed for HistA-… and HistB-…` → `HistA` date + `partial` missing `HistB-…`, isolation `verifyOtherWorkspaceIsolation` → `true` (other workspace `abstained|clarification` for `HistA-…`), reload `asker` retains `2026-12-01` (backend persistence, not conversational context), before-history `2026-09-15` abstains.
- Screenshots (remote `docs/screenshots/historical/persistent-*.png`, 1440×900, readable, not hidden DOM — after `setViewportSize 1440×900` + `freezeRender`): `persistent-before.png`, `persistent-approvals.png`, `persistent-after-approve.png`, `persistent-after.png`, `persistent-history.png`, `persistent-approver.png`, `persistent-past.png`, `persistent-two-proj.png`, `persistent-reload.png`, `persistent-before-history.png` (10, from `e2e/persistent-history.spec.ts` `page.screenshot`).
- DB: cloud Postgres `54322`, workspace `WORKSPACE_ID` (`Northwind Software`, real `workspaces` ID, not random), no `HISTORICAL_FIXTURE` in-memory, real `audit_log`/`history_snapshots` with `ts 2026-10-10`/`2026-10-20` for `HistA` (`2026-11-01→2026-11-15` rev2, `2026-11-15→2026-11-22` rev3), `DATABASE_URL` via `supabase status` (not printed). `teardownPersistentBrowserFixture` deleted by IDs (`projectAlpha`, `milestoneAlpha`, `projectBeta`, `milestoneBeta`, `accountId`, `meetingId`, `memberships`, `auth.users`, `profiles`) after persistence assertion in `finally`; `workspaces` preserved. Prior orphan `HistA-…` not present (verified `SELECT name FROM projects WHERE workspace_id='northwind-demo'` → only `Acme` before run).
- Second run at `b9752c1` before fix (2.3m) failed at `e2e/persistent-history.spec.ts:165` `locator.click: Timeout 15000ms` (Approve button, SwiftShader contention) — not waitOnline; fixed via evaluate click. No `waitOnline` failure after config fix.

**Checks for edits:** `pnpm typecheck` 3/3 passed (39s), no new deps/services, no `pnpm test:e2e` full suite (bounded task, focused `persistent-history` only per brief). Original demo fixtures unchanged (`packages/shared` demo, `supabase/seed`).

## Deviations / preservation

- `playwright.config.ts` now `reuseExistingServer: PERSISTENT_HISTORY==="1" ? false : !CI` for both `2601` and `5201` (minimal config, not product Ask tuning, not timeout inflation, not auth bypass).
- `e2e/persistent-history.spec.ts` Approve click via `page.evaluate` (robust, same as `robustAsk` fill, not `noWaitAfter` timeout increase).
- Remote bundle transfer via `git bundle` / `scp` with `ssh.exe -F NUL ...` (no push, no reset, no env dump). Preserved `~/workspace/Commonplace` dirty checkout; only `Commonplace-verify` moved from `f3164f9` → `b9752c1` → `0d0f5da` (docs + 2-file fix).
- No `HISTORICAL_FIXTURE` in-memory, no direct `repo.approveChange` in test body, no `PERSISTENT_ENV` guess, no `Ask` prompt tuning, no shared schema redesign.

## Files changed outside "Owns"

- `playwright.config.ts` (setup, owned narrowly for this connection fix per brief) and `e2e/persistent-history.spec.ts` (owned for persistent browser per `PHASE_2_PERSISTENT_BROWSER.md`). No shared `packages/shared` schema edits. `docs/reports/v2/PHASE_2-BROWSER-CONNECTION.md` and `docs/v2/START_HERE.md` are owned for this task.

## Requests

- None — existing stack/contract/ownership restrictions remain; no shared schema redesign needed.

## How to verify

```powershell
git rev-parse HEAD  # 0d0f5da7c (or b9752c1 parent, docs-only diff)
cat docs/reports/v2/PHASE_2-BROWSER-CONNECTION.md
pnpm typecheck  # 3/3
# cloud (cert valid to 2026-12-07T17:09:47Z, now 2026-12-07T09:00Z)
C:\Windows\System32\OpenSSH\ssh.exe -F NUL -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -i "C:/Users/hp/.ssh/docker_sandbox" -o CertificateFile="C:/Users/hp/.ssh/commonplace_cloud/cert.pub" -o UserKnownHostsFile="C:/Users/hp/.ssh/commonplace_cloud/known_hosts" user@ssh.sandboxes-cloud.docker.com 'cd ~/workspace/Commonplace-verify && git log --oneline -3; ls -lh docs/screenshots/historical/persistent-*.png; cat /tmp/final_browser3.log | tail -n 50'
# expect 1 passed (4.5m), REMOTE_EXIT:0, 10 screenshots 1440×900, POST 200, HistA-<suffix> dates, Alice Persist, isolation true
```

Local demo unchanged: `pnpm dev` → `http://localhost:5173/?noao` etc. (no `PERSISTENT_HISTORY`).

## Open questions

- None for this boundary — `f87d26a` My day navigation now browser-verified via `ApprovalsPanel` staying `Approvals` after last approve (receipt-history visible). Remaining V2 gates per `PHASE_2-FINAL-MEASUREMENT.md`: semantic retrieval `v2_vector` pgvector, broader `history_snapshots` coverage beyond `HistA`, live semantic judge — not closed by this literal diagnostic or browser pass.

## Next

- No Phase 3 or deployment. Remaining product work per `PHASE_2-FINAL-MEASUREMENT.md` (vector, history, live judge) stays open. This task is complete; next is owner review at `V2-G2`.
