# PHASE_2-PERSISTENT-BROWSER — two-user persistent cloud browser (isolated HistA/B)

**Status:** passed (one strict run, 4.2m, see blockers below)

**Tested commit:** local `6a55697` / remote `448c4d9` (content-identical, detached HEAD `bde2d5f` + `448c4d9`), parent `a972d32`. Cloud checkout `/home/agent/workspace/Commonplace-verify` at `448c4d916` (remote) / `6a55697` (local). Cert `C:/Users/hp/.ssh/commonplace_cloud/cert.pub` valid 2026-12-06T17:04:47Z to 2026-12-07T17:09:47Z, `user@ssh.sandboxes-cloud.docker.com` via `C:/Users/hp/.ssh/docker_sandbox`.

**Scope preserved:** No repo/direct-HTTP fallback for approval acceptance, no broad name-based deletes, no weakened assertions, no disabled cleanup. Reviewer changes at `a972d32` kept: `data-change-id` exact card, `waitForResponse` for `/proposed-changes/:id/approve` 200, `pendingCard` removal, `receipt-history` approved, `finally` cleanup by IDs.

**Diagnosis of first failing boundary:**
- Before fix, `e2e/persistent-history.spec.ts` used static `Alpha`/`Beta` names in shared `WORKSPACE_ID=northwind-demo`. Abandoned `Alpha` rows from prior failed runs hijacked `resolveEntities` (shared token `alpha`, substring `includes`), and `HISTORICAL_FIXTURE` vs `Acme` demo not the cause. First strict run on `a972d32` timed out at `waitAskAnswer` for `2026-11-22` (answer was `2026-12-01` from orphan or no answer).
- Fix: `apps/server/src/dev/persistentBrowserFixture.ts` now creates per-run `HistA-<suffix>` / `HistB-<suffix>` (`suffix=uuid[0:8]`, hyphen kept so token is `hista-<suffix>` not `alpha`), exposes `projectAlphaName`/`projectBetaName`, seeds `Alpha→HistA` etc. All `robustAsk` questions in `e2e/persistent-history.spec.ts` now use `fixture.projectAlphaName`/`projectBetaName` (tied to actual IDs), so orphan `Alpha`/`Beta` cannot hijack. Cleanup remains ID-based (`projectAlpha`, `milestoneAlpha` etc.) in `finally`.
- Product bug found via strict observation: `apps/web/src/ui/RightDrawer.tsx` hid `ApprovalsPanel` (and its `Decided` receipts) when `pending.length===0`. After UI approving the last pending, `hasPending` false → `showApprovals` false → drawer switched to `My day` (diagnostic drawer HTML: `<h2>My day</h2>` with no `receipt-history`). Test waited for `receipt-history` 30s and timed out even though `POST /proposed-changes/:id/approve` returned `200 {"ok":true}` and `pendingCard` count 0. Fix: `RightDrawer` now keeps `Approvals` tab always visible (`showApprovals = tab==="approvals"`), title `Approvals` vs `Approvals (n)`, so `Decided` stays visible after last approve. This is minimal product change, not a test workaround.
- Other tightenings in same pass: `e2e` now requires fatal citations (`current` for status, `approved` for history), exact approver `Alice Persist` (userA `Alice Persist`, not permissive `/alice|bob/`), `noWaitAfter:true` on `Approve` click to avoid SwiftShader navigation wait.

**Strict run outcome (cloud, one run, no fallback):**
- Command (remote): `bash -lc 'PERSISTENT_HISTORY=1 npx playwright test e2e/persistent-history.spec.ts --project=chromium --reporter=list'` on `Commonplace-verify` (web 5201, server 2601, `PERSISTENT_HISTORY=1` → `AUTH_MODE=supabase`, `VITE_AUTH_MODE=supabase`, `VITE_API=http`, `V2_ENABLED=1`, `FixtureLlm`, `DATABASE_URL` from `supabase status`). Supabase healthy (`supabase_db_meta-virtual`, `supabase_kong_meta-virtual` etc., 12 containers).
- Result: **1 passed (4.3m)** on `448c4d9`. No `test.skip`.
- Observed UI POSTs (Playwright `waitForResponse`, sanitized):
  - `POST /proposed-changes/<pendingChangeId>/approve` → `200` (exact `fixture.pendingChangeId`, `HistA-<suffix>` `2026-11-22→2026-12-01`), `pendingCard` count 0, `receipt-history` visible with `approved`.
  - Asker `POST /ask/v2` via `AskPanel` (no direct `askV2Question` in test body): `200` with `kind: answer|partial`, `answer` contains `2026-11-22` before, `2026-12-01` after, history `2026-11-01 became 2026-11-15` + `2026-11-15 became 2026-11-22`, past `2026-11-15 as of 2026-10-12`, `I don't have a record` for `2026-09-15`, `partial` with `Missing evidence: HistB-<suffix>` for two-project interval. No auth headers logged.
- B flow (no reload between before/after): `asker` asked `What is go-live for HistA-<suffix>?` → `2026-11-22` (current, `current HistA-…` citation), `A` approved via `ApprovalsPanel` `Approve` (UI click, `force:true,noWaitAfter`), `asker` after `2500ms` re-asked same question without reload → `2026-12-01` (current, `current` citation), history `What changed for HistA-<suffix> between …` → two approved changes, `Who approved that change?` → `approved by Alice Persist` (exact, citation `approved by Alice Persist`), past `What was go-live … as of 2026-10-12?` → `2026-11-15`, current after past still `2026-12-01`, two-project `What changed for HistA-… and HistB-…` → `HistA` date + `partial` missing `HistB-…`, isolation `verifyOtherWorkspaceIsolation` → `true` (other workspace `abstained|clarification` for `HistA-…`), reload `asker` retains `2026-12-01`, before-history `2026-09-15` abstains.
- Screenshots (remote `docs/screenshots/historical/persistent-*.png`, 1440×900): `persistent-before.png`, `persistent-approvals.png`, `persistent-after-approve.png`, `persistent-after.png`, `persistent-history.png`, `persistent-approver.png`, `persistent-past.png`, `persistent-two-proj.png`, `persistent-reload.png`, `persistent-before-history.png` (readable, not hidden DOM).
- DB: cloud Postgres `54322`, `northwind-demo` workspace, no `HISTORICAL_FIXTURE` in-memory, real `audit_log`/`history_snapshots` with `ts 2026-10-10`/`2026-10-20` for `HistA`, `DATABASE_URL` via `supabase status` (not printed). `teardownPersistentBrowserFixture` deleted by IDs (`projectAlpha`, `milestoneAlpha`, `projectBeta`, `milestoneBeta`, `accountId`, `meetingId`, `memberships`, `auth.users`, `profiles`) after persistence assertion; `workspaces` preserved. Prior orphan `Alpha` (`49d208bf…`) deleted via ID before run; `HistA-…` orphans from earlier 15m timeout cleaned via same ID path (DB after run: only `Acme Payments Integration` remains, verified `SELECT name FROM projects WHERE workspace_id='northwind-demo'`).

**Checks for edits:** `pnpm typecheck` 3/3, `pnpm lint` 3/3 (touched `apps/server`, `apps/web`, `e2e`). No paid calls, no new dependencies/services/deployments/push, no subagents.

**Deviations:** Product `RightDrawer` now keeps `Approvals` tab even with 0 pending so `Decided` receipts remain visible after last approval (required for reviewer receipt assertion; otherwise UI hid receipts). E2E `noWaitAfter` on `Approve` click is SwiftShader navigation-wait workaround, not a fallback bypass.

**Files changed outside "Owns":** none (owned: `apps/server/src/dev/persistentBrowserFixture.ts`, `apps/web/src/ui/RightDrawer.tsx`, `e2e/persistent-history.spec.ts`). `docs/reports/v2/PHASE_2-PERSISTENT-BROWSER.md` is the report.

**How to verify (owner, cloud):**
```
# local (if cloud not available, test will skip with DATABASE_URL missing)
pnpm typecheck && pnpm lint
# cloud (cert valid to 2026-12-07T17:09:47Z)
# 1. transfer this commit to /home/agent/workspace/Commonplace-verify (scp RightDrawer.tsx + persistent-history.spec.ts + persistentBrowserFixture.ts, git add+commit)
# 2. ensure orphan HistA/B cleaned (psql northwind-demo, delete by IDs shown in check)
# 3. run once:
PERSISTENT_HISTORY=1 npx playwright test e2e/persistent-history.spec.ts --project=chromium --reporter=list
# expect 1 passed, approve POST 200, pendingCard 0, receipt-history approved, asker before 2026-11-22 current, after 2026-12-01 current, history approved, approver Alice Persist, past 2026-11-15, reload 2026-12-01, isolation true
```

**Open questions:** Orphan accumulation from 15m timeout runs (when `finally` cleanup is delayed) still leaves `HistA-…` rows visible as `receipt-history` 7 elements; test now handles via filtered `approved` check but DB would grow. Consider periodic ID-based Janitor by `created_at` older than 1h (not by name) or keep as is.

**Next:** This slice does not close V2 gates. Remaining per `docs/v2/PHASE_2_PERSISTENT_BROWSER.md`: honest missing-history gap, vector/embedding choice unauthorised, paid live-model quality not run, Phase 3 not started. Do not declare all V2 gates closed.

*Evidence sanitized: no auth headers, tokens, or connection URLs printed; only statuses, dates, names, and synthetic IDs.*
