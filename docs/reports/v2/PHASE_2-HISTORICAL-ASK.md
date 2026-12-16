# PHASE_2-HISTORICAL-ASK — trustworthy historical Ask V2 (panel demo)

**Branch:** `codex/v2-0a-baseline` — base `373b036` (`f58d53d` go-live) → `6a27da4` (snapshot/projection) → `25e6d61` (panel fixture) → `HEAD` (desktop readable + clean demo)  
**Status:** **partial** — usable desktop panel walkthrough demonstrated, not first-release complete  
**Prerequisite:** `PHASE_2_HISTORICAL_ASK.md`, `AI_FOCUS_HANDOFF.md`, `PHASE_1_MEMORY.md` history/snapshot, `PHASE_2_ASK.md`, `V2_IMPLEMENTATION_PLAN` §2/4/5, `ARCHITECTURE.md` 12.5–12.6, `PHASE_2_PRODUCT_DEMO.md`, review `PHASE_2-6a27da4-review.md` (48 Ask tests, Postgres `snapshots` added, panel overlay issue)

## Done — material integration

- **Per-target provenance, no unrelated snapshot hiding gaps:** `pipeline.ts` filters supporting audit by `table=rowId, workspace, ts≤asOf, after.targetDate === projected date` (actual `targetDate` provenance). `valueAsOf` per-`rowId` via `snapshotsForHistory` (workspace+table+row scope); `historicalByMilestone` per-milestone. Global `snapshotsAvailable` only for honest `coverage` gap label. Two-project `Alpha+Beta` keeps identities, Beta `partialMissing` even though Alpha has snapshots.

- **No mutation, typed projections:** Removed `m.targetDate = h` / `(m as any)._unknownAsOf`. `HistoricalState = {date, evidence, provenance}|null` per milestone, `facts.milestones` uses historical date, `collected` patched to cite actual `change`/`snapshot` with correct `revision`/`authority`/`approverName`. Verified `past as of 2026-10-12 → 2026-11-15` then `current → 2026-11-22` leaves `repo.milestone` unchanged.

- **Snapshot reads connected:** `InMemoryRepo.historySnapshots` stores `workspaceId`, exposes `Repo.snapshots?(claims)` (optional, `withUser` RLS, `workspace_id` predicate). `PostgresRepo.snapshots` added by reviewer (`withUser`, `SELECT ... FROM history_snapshots WHERE workspace_id=$1`), preserved. `AskV2` fetches `snapshots` for explicit `as of|on YYYY-MM-DD` and passes to `valueAsOf`; audit-only fallback is bounded field-history with honest gap.

- **Clock vs past-state:** `explicitAsOf = extractAsOfDate(question)`; `rawAsOf = explicitAsOf ?? (input.asOf && past-tense ? input.asOf : null)`; `reference = input.asOf ?? now` for `resolveInterval`.

- **Follow-up semantics:** `approve_provenance` = most recent approved/rejected from previous `outputClaims` (`changeIds` from `outputClaims`), sorted by `audit.ts` desc, tied same `ts` → multiple claims.

- **Synthetic historical fixture (opt-in, isolated):** `apps/server/src/dev/historicalFixture.ts` `maybeSeedHistoricalFixture` — `HISTORICAL_FIXTURE=1` seeds `WORKSPACE_ID` (`dev:Maya`) with `Alpha` (`Go-live` `2026-11-01`→`2026-11-15` Alice `2026-10-10` →`2026-11-22` Bob `2026-10-20`, rejected `2026-11-30`, pending `2026-12-01`, tasks `Backend API` blocked etc.) + `Beta` (`2026-11-10` no history) + synthetic meeting `00000000-0000-4000-8000-000000000099`. `apps/server/src/index.ts` loads it only when `HISTORICAL_FIXTURE=1` (normal `pnpm dev` Acme unchanged). `playwright.config.ts` forwards `HISTORICAL_FIXTURE` only when `process.env.HISTORICAL_FIXTURE==="1"` → `"1"` else `"0"` (reviewer isolation fix), `e2e/historical-ask-panel.spec.ts` `test.skip(process.env.HISTORICAL_FIXTURE!=="1")`.

- **Panel walkthrough via real HTTP + AskPanel at desktop:** `e2e/historical-ask-panel.spec.ts` now loads at `640×360` for SwiftShader (`waitReady`/`waitOnline` 70s+230s bound), then `setViewportSize({1440,900})`, dismisses `Call` (`Dismiss`) and collapses `.pan-drawer` (`Collapse panel`) via real UI clicks before `freezeRender`, so `Ask` answer/citations are readable (review: `640×360` hid behind `Approvals`/`People`). Exercises `askV2Api.askV2` → `POST /ask/v2` (`question`+`priorTurns`, `VITE_API=http`), not direct `askV2Question`. `HISTORICAL_FIXTURE=1` run **1 passed (3.2m)** hybrid, `HISTORICAL_FIXTURE=0` clean `demo.spec.ts` **1 passed (12.5m)** — separate servers, no claim of clean baseline from fixture run.

  Walkthrough (observed, `HISTORICAL_FIXTURE=1`, `1440×900`):
  1. `What is the go-live for Alpha?` → `Alpha Go-live is 2026-11-22` (`project Alpha current` + `milestone Go-live current`) — `01-current-deadline.png` (readable, `Citations for claim 1` → `current Alpha`/`current Go-live`)
  2. `Why is Alpha blocked?` → `Blocked: Waiting on vendor` (`task Backend API` current) — `02-blocker.png`
  3. `Who owns the open work on Alpha?` → `"Design review" is owned by alice` + `"Backend API" is owned by bob` (lower-case `DEMO_PEOPLE` keys, checks `toLowerCase`) — `03-owner.png`
  4. `What was the go-live for Alpha as of 2026-10-12?` → `Alpha Go-live is 2026-11-15 as of 2026-10-12` (`Change 000…001` approved by alice rev2) — `04-past-deadline.png` (`approved` visible)
  5. `What is the go-live for Alpha?` again → `2026-11-22` (no mutation) — `04b-current-after-past.png`
  6. `What changed for Alpha between 2026-10-09 and 2026-10-21?` → `Go-live changed: 2026-11-01 became 2026-11-15` + `2026-11-15 became 2026-11-22` (rejected excluded) — `05-interval.png`
  7. `Who approved that change?` (follow-up) → `approved by bob` (`000…002` most recent by `audit.ts`) — `06-approver.png`
  8. `What was the go-live for Alpha as of 2026-09-15?` → `I don't have a record of that.` (`abstained`, `valueAsOf` null) — `07-before-history.png`
  9. `What changed for Alpha and Beta between 2026-10-09 and 2026-10-21?` → `Alpha …` + `Missing evidence: No linked approved history is recorded for Beta in …;` (`partial`, no blend) — `08-two-projects.png`

  Screenshots `docs/screenshots/historical/01-08.png` (9 with `04b`) at `1440×900` now readable (answer, `Citations for claim N` → `approved … approved by …` / `current …`, `Interval …`, `History coverage … gap(s)`, `Missing evidence: …`). `e2e/demo.spec.ts` on clean `HISTORICAL_FIXTURE=0` still passes (Acme `15 Nov`→`22 Nov` wall, `Approvals (4)`→`My day`).

## How the owner can reproduce (Windows PowerShell, no paid calls)

```powershell
# 1. Unit checks (no DB)
pnpm install
npx pnpm --filter @office/server exec vitest run src/ask/v2 --reporter verbose  # 48/6 (historical 10)

# 2a. Historical panel walkthrough (real UI, synthetic Alpha/Beta, Acme preserved for others)
$env:HISTORICAL_FIXTURE="1"; $env:V2_ENABLED="1"; npx pnpm exec playwright test e2e/historical-ask-panel.spec.ts --project=chromium
# → 1 passed (3.2m), screenshots docs/screenshots/historical/ (1440×900, readable)

# 2b. Manual panel at desktop (same fixture)
$env:HISTORICAL_FIXTURE="1"; $env:V2_ENABLED="1"; npx pnpm dev
# open http://localhost:5173/?name=Maya  (web 5173, server 2567, V2_ENABLED, HISTORICAL_FIXTURE)
# Ask: "What is the go-live for Alpha?" → 2026-11-22
#      "What was the go-live for Alpha as of 2026-10-12?" → 2026-11-15 as of 2026-10-12 (cites Change 000…001 approved by alice)
#      "What changed for Alpha between 2026-10-09 and 2026-10-21?" → two changes
#      "Who approved that change?" → bob
#      "What was the go-live for Alpha as of 2026-09-15?" → abstained
#      "What changed for Alpha and Beta between …?" → Alpha + Beta missing

# 2c. HTTP startup commands (PowerShell, explicit VITE_API=http + V2_ENABLED)
# Server (2567) + Web (5173) separately:
$env:HISTORICAL_FIXTURE="1"; $env:V2_ENABLED="1"; $env:PORT="2567"; npx pnpm --filter @office/server dev
$env:WEB_PORT="5173"; $env:VITE_SERVER_URL="http://localhost:2567"; $env:VITE_API="http"; npx pnpm --filter @office/web dev
# curl:
curl.exe -s -X POST http://localhost:2567/ask/v2 -H "Authorization: Bearer dev:Maya" -H "Content-Type: application/json" -d '{"question":"What was the go-live for Alpha as of 2026-10-12?"}' | jq
# → answer "Alpha Go-live is 2026-11-15 as of 2026-10-12" claims[0].evidence[0].sourceId 000…001 authority approved approverName alice

# 3. Clean demo without fixture (proves isolation)
$env:HISTORICAL_FIXTURE="0"; $env:V2_ENABLED="1"; npx pnpm exec playwright test e2e/demo.spec.ts --project=chromium
# → 1 passed (12.5m) on clean Acme (15 Nov wall, no Alpha/Beta), not claimed from fixture run
# Or: $env:CI="1"; $env:HISTORICAL_FIXTURE="0"; npx pnpm exec playwright test e2e/demo.spec.ts --project=chromium

# 4. Normal dev without fixture (Acme only)
npx pnpm dev  # no HISTORICAL_FIXTURE → Alpha/Beta absent
```

## Evidence

- `git diff 25e6d61..HEAD --stat` — `playwright.config.ts` (isolation), `e2e/historical-ask-panel.spec.ts` (1440 hybrid + panel close), `ask/v2/pipeline.ts` (per-target after.targetDate, table/row/workspace), `dev/historicalFixture.ts`/`index.ts` (opt-in), `docs/screenshots/historical/` (9 at 1440), this report, `START_HERE.md`.
- Focused checks: `vitest run src/ask/v2` 48/6, `historical.test.ts` 10/10; `tsc --noEmit` 0, `eslint src --max-warnings 0` 0 (server/shared/web).
- Browser: `historical-ask-panel` 1 passed (3.2m, 1440×900, `Citations for claim 1` → `approved`/`current` visible, `Interval`/`Missing evidence: Beta` readable), `demo.spec.ts` clean `HISTORICAL_FIXTURE=0` 1 passed (12.5m, `15 Nov`→`22 Nov`), previous `HISTORICAL_FIXTURE=1` demo also passed (11.8m) but not claimed as clean baseline.
- DB: `PostgresRepo.snapshots` exists (reviewer `withUser` workspace predicate, `SELECT ... FROM history_snapshots WHERE workspace_id=$1`), but `DATABASE_URL` not set, `docker` not found — real-DB snapshot/freshness checks not run (candid gate, no reset/paid service).

## Deviations and why

- `Repo.snapshots?` optional to keep `EvalRepo` compiling; InMemory implements, Postgres via reviewer.
- Desktop `1440×900` for Ask is hybrid: load at `640×360` for SwiftShader (70s+230s bound), then `setViewportSize({1440,900})` + `Dismiss`/`Collapse panel` clicks before `freezeRender` — readable without deleting DOM or mocking.
- `e2e` citation checks now assert `approved`/`2026-11-15` in `pan-item-reason` (date is in claim text, citation shows `approved` + `Change`), not strict `current` vs `approved` confusion.

## Files changed outside Owns

- `playwright.config.ts` — `HISTORICAL_FIXTURE` forwarding only when `=== "1"` else `"0"` (isolation fix, reviewer).
- `apps/server/src/db/repo.ts` / `postgres.ts` — `historySnapshots` + optional `snapshots` read (approved wiring).

## How to verify

```powershell
npx pnpm --filter @office/server exec tsc --noEmit -p tsconfig.json
npx pnpm --filter @office/server exec eslint src --max-warnings 0
npx pnpm --filter @office/server exec vitest run src/ask/v2 --reporter verbose
$env:HISTORICAL_FIXTURE="1"; npx pnpm exec playwright test e2e/historical-ask-panel.spec.ts --project=chromium
$env:HISTORICAL_FIXTURE="0"; npx pnpm exec playwright test e2e/demo.spec.ts --project=chromium  # clean
```

## Remaining first-release checklist

- [x] **Implemented:** InMemory `historySnapshots` + `Repo.snapshots?`, `AskV2` per-target `valueAsOf` + `after.targetDate` provenance, no mutation, clock distinction, follow-up most-recent, synthetic `Alpha`/`Beta` opt-in, panel walkthrough `1440×900` readable, clean demo still passes.
- [x] **Verified:** `historical.test.ts` 10/10, `src/ask/v2` 48/48, `tsc`/`eslint` 0, `historical-ask-panel` 1 passed (3.2m, 1440, `approved`/`Missing evidence: Beta` visible), `demo.spec.ts` clean `0` 1 passed (12.5m).
- [ ] **Blocked — real-DB:** `PostgresRepo.snapshots` (`withUser` RLS) + `pnpm db:start` + `withUser` `valueAsOf`/`coverageFor` earliest `captured_at` vs field-history, two-user approval-freshness on real Postgres + Supabase auth (`HANDOFF` slot) — `DATABASE_URL` not set, `docker` not found, not fabricated.
- [ ] **Blocked — no new migration:** `history_snapshots` table already migrated, only read path needed.

## Next

- `pnpm db:start` + Postgres historical variant (real `history_snapshots` + `audit_log` table/row/workspace scope) when `DATABASE_URL` available.
- Optional UI date picker for `asOf` (currently phrase only).
- V2-G2 review; do not declare first-release complete from unit/browser alone.
