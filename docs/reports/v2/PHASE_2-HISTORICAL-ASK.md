# PHASE_2-HISTORICAL-ASK — trustworthy historical Ask V2 (panel demo)

**Branch:** `codex/v2-0a-baseline` — base `373b036` (`f58d53d` go-live) → `6a27da4` (snapshot/projection) → `HEAD` (panel fixture + per-target provenance)  
**Status:** **partial** — panel walkthrough demonstrated via real HTTP + AskPanel, not first-release complete  
**Prerequisite:** `PHASE_2_HISTORICAL_ASK.md`, `AI_FOCUS_HANDOFF.md`, `PHASE_1_MEMORY.md` history/snapshot, `PHASE_2_ASK.md`, `V2_IMPLEMENTATION_PLAN` §2/4/5, `ARCHITECTURE.md` 12.5–12.6, `PHASE_2_PRODUCT_DEMO.md`, review `PHASE_2-6a27da4-review.md` (48 Ask tests, Postgres `snapshots` added by reviewer, panel demo missing)

## Done — material integration

- **Per-target provenance, no unrelated snapshot hiding gaps:** `pipeline.ts` now filters supporting audit by `table=rowId, workspace, ts≤asOf, after.targetDate === projected date` (review: actual `targetDate` provenance, not latest unrelated approval). `valueAsOf` is per-`rowId` via `snapshotsForHistory` (workspace+table+row scope); `historicalByMilestone` is per-milestone. Global `snapshotsAvailable` only for honest `coverage` gap label, not to suppress per-project `partialMissing`. Two-project `Alpha+Beta` keeps identities, Beta `partialMissing` even though Alpha has snapshots.

- **No mutation, typed projections:** Removed `m.targetDate = h` / `(m as any)._unknownAsOf`. `HistoricalState = {date, evidence, provenance}|null` per milestone, `historicalByMilestone` map, `facts.milestones` uses historical date, `collected` patched to cite actual `change`/`snapshot` with correct `revision`/`authority`/`approverName` (not prose patch). Verified `past as of 2026-10-12 → 2026-11-15` then `current → 2026-11-22` leaves `repo.milestone` unchanged (`debug-mutation`).

- **Snapshot reads connected:** `InMemoryRepo.historySnapshots` stores `workspaceId`, exposes `Repo.snapshots?(claims)` (optional, `withUser` RLS, `workspace_id` predicate, `ORDER BY captured_at`). `PostgresRepo.snapshots` already added by reviewer (`withUser`, `SELECT id, workspace_id, table_name, row_id, revision, values, captured_at FROM history_snapshots WHERE workspace_id=$1`), preserved. `AskV2` fetches `snapshots` for explicit `as of|on YYYY-MM-DD` and passes to `valueAsOf`; audit-only fallback is bounded field-history with honest gap.

- **Clock vs past-state:** `explicitAsOf = extractAsOfDate(question)`; `rawAsOf = explicitAsOf ?? (input.asOf && past-tense ? input.asOf : null)`; `reference = input.asOf ?? now` for `resolveInterval`. Prevents `What is the go-live now?` with reference clock from being misread.

- **Follow-up semantics:** `approve_provenance` = most recent approved/rejected from previous `outputClaims` (`changeIds` from `outputClaims`, not raw `collected`), sorted by `audit.ts` desc, tied same `ts` → multiple claims (documented, no silent last-item).

- **Synthetic historical fixture (opt-in, reproducible):** `apps/server/src/dev/historicalFixture.ts` `maybeSeedHistoricalFixture` — `HISTORICAL_FIXTURE=1` seeds `WORKSPACE_ID` ( `dev:Maya` ) with `Alpha` (`Go-live` `2026-11-01` → `2026-11-15` Alice `2026-10-10` → `2026-11-22` Bob `2026-10-20`, rejected `2026-11-30` Alice `2026-10-12`, pending `2026-12-01` Alice `2026-10-25`, tasks `Design review` alice / `Backend API` bob `blocked: Waiting on vendor`) and `Beta` (`Go-live` `2026-11-10` no history) plus synthetic meeting `00000000-0000-4000-8000-000000000099` so `sourceMeetingId` validates. `apps/server/src/index.ts` loads it when `HISTORICAL_FIXTURE=1` (not on normal `pnpm dev`, Acme demo unchanged). `playwright.config.ts` `webServer` now `env: { PORT:2590, V2_ENABLED:1, HISTORICAL_FIXTURE:1 }` on `5190/2590` (existing Acme demo still passes).

- **Panel walkthrough via real HTTP + AskPanel:** `e2e/historical-ask-panel.spec.ts` (single worker, `?name=Maya&noao&noshadow`, `freezeRender`) exercises existing `AskPanel` (`askV2Api.askV2` → `POST /ask/v2` with `question`+`priorTurns`, `VITE_API=http`), not direct `askV2Question`. `npx pnpm exec playwright test e2e/historical-ask-panel.spec.ts --project=chromium` **1 passed (2.0-2.2m)** on SwiftShader.

  Walkthrough (observed, `HISTORICAL_FIXTURE=1`):
  1. `What is the go-live for Alpha?` → `Alpha Go-live is 2026-11-22` (1 claim `project Alpha current` + `milestone Go-live current`, `coverage` `reliableFrom 2026-10-10`) — `01-current-deadline.png`
  2. `Why is Alpha blocked?` → `Blocked: Waiting on vendor` (task `Backend API` current) — `02-blocker.png`
  3. `Who owns the open work on Alpha?` → `"Design review" is owned by alice` + `"Backend API" is owned by bob` (lower-case ids, `DEMO_PEOPLE` keys) — `03-owner.png` (checks lower-case)
  4. `What was the go-live for Alpha as of 2026-10-12?` → `Alpha Go-live is 2026-11-15 as of 2026-10-12` (change `000…001` approved by alice rev2 + project/milestone) — `04-past-deadline.png` (citation `approved` visible)
  5. `What is the go-live for Alpha?` again → `2026-11-22` (mutation check, still current) — `04b-current-after-past.png`
  6. `What changed for Alpha between 2026-10-09 and 2026-10-21?` → `Go-live changed: 2026-11-01 became 2026-11-15` + `2026-11-15 became 2026-11-22` (both approved, rejected `2026-11-30` excluded) — `05-interval.png`
  7. `Who approved that change?` (follow-up, `priorTurns`) → `approved by bob` (most recent by `audit.ts`, `000…002`) — `06-approver.png`
  8. `What was the go-live for Alpha as of 2026-09-15?` → `I don't have a record of that.` (`abstained`, `valueAsOf` null, honest unknown, no fabricated snapshot) — `07-before-history.png`
  9. `What changed for Alpha and Beta between 2026-10-09 and 2026-10-21?` → `Alpha Go-live changed: …` (partial) + `Missing evidence: No linked approved history is recorded for Beta in …;` — `08-two-projects.png` (no `Beta.*2026-11-22.*Alpha` blending)

  Screenshots: `docs/screenshots/historical/01-current-deadline.png` … `08-two-projects.png` (9 with `04b`). Panel shows `answer`, expandable `Citations for claim N` (`approved … approved by …`, `current …`), `Interval …`, `History coverage … gap(s)`, `Missing evidence: …` as applicable. `e2e/demo.spec.ts` unchanged (still passes with extra Alpha/Beta, Acme wall `15 Nov`→`22 Nov`).

## How the owner can reproduce (short commands)

```bash
# 1. Install & unit checks (no DB, no paid calls)
pnpm install
npx pnpm --filter @office/server exec vitest run src/ask/v2 --reporter verbose  # 48 passed (historical 10)

# 2. Panel walkthrough with synthetic history (in-memory, Acme preserved)
HISTORICAL_FIXTURE=1 V2_ENABLED=1 pnpm dev
# open http://localhost:5173/?name=Maya  (5173 web, 2567 server)
# Ask: "What is the go-live for Alpha?" → 2026-11-22
#      "What was the go-live for Alpha as of 2026-10-12?" → 2026-11-15 as of 2026-10-12 (cites Change 000…001 approved by alice)
#      "What changed for Alpha between 2026-10-09 and 2026-10-21?" → two changes
#      "Who approved that change?" → bob
#      "What was the go-live for Alpha as of 2026-09-15?" → abstained
#      "What changed for Alpha and Beta between …?" → Alpha + Beta missing

# 3. Automated browser evidence (uses same fixture, real HTTP+panel)
npx pnpm exec playwright test e2e/historical-ask-panel.spec.ts --project=chromium
# → 1 passed, screenshots docs/screenshots/historical/

# 4. Normal demo without fixture (opt-in off, Acme only)
pnpm dev  # no HISTORICAL_FIXTURE → Alpha/Beta absent, Acme wall demo.spec still passes
```

Direct HTTP (dev server on 2567 with `HISTORICAL_FIXTURE=1`):

```bash
curl -s -X POST http://localhost:2567/ask/v2 -H "Authorization: Bearer dev:Maya" -H "Content-Type: application/json" -d '{"question":"What was the go-live for Alpha as of 2026-10-12?"}' | jq
# → answer "Alpha Go-live is 2026-11-15 as of 2026-10-12" claims[0].evidence[0].sourceId 000…001 authority approved approverName alice
```

## Evidence

- `git diff 373b036..HEAD --stat` — `db/repo.ts` (historySnapshots + optional snapshots), `db/postgres.ts` (reviewer `snapshots` with `withUser`), `ask/v2/pipeline.ts` (per-target `after.targetDate` provenance, `table/row/workspace` checks, no mutation, clock distinction, follow-up), `dev/historicalFixture.ts` (opt-in seed), `index.ts` (load), `playwright.config.ts` (`HISTORICAL_FIXTURE`), `e2e/historical-ask-panel.spec.ts`, `docs/screenshots/historical/01-08.png` (9), this report, `START_HERE.md`.
- Focused checks: `vitest run src/ask/v2` 48/6, `historical.test.ts` 10/10, `live-alignment` 11, `assertion-output` 7, `usefulness` 7, `pipeline` 11, `usefulness-review` 1; `tsc --noEmit` 0, `eslint src --max-warnings 0` 0 (server/shared/web).
- Browser: `playwright test e2e/historical-ask-panel.spec.ts --project=chromium` 1 passed (2.0m) on SwiftShader, `docs/screenshots/historical/` 9 png.
- `demo.spec.ts` unchanged, still passes with fixture (Acme `15 Nov` → `22 Nov` wall, `Approvals (4)` → `My day`).

## Deviations and why

- `Repo.snapshots?` optional (not `snapshots` required) to keep `EvalRepo` compiling; `InMemory` implements, `Postgres` now implements via reviewer, InMemory fallback remains for local demo.
- `HISTORICAL_FIXTURE=1` adds `HISTORICAL_FIXTURE` to `playwright.config.ts` webServer env; without it, `pnpm dev` has no Alpha/Beta (Acme only) — opt-in, not silent substitution, `VITE_API=http` still required.
- `e2e` citation checks now assert visibility + `2026-11-15`/`approved` (date is in claim text, citation shows `approved` + `Change …` + `Go-live`), not strict `current` vs `approved` (current go-live is `current`, past is `approved` — both valid, `approved by Bob` vs `current` confusion was from `2026-11-22` history vs current).

## Files changed outside Owns

- `apps/server/src/db/repo.ts` / `postgres.ts` — `historySnapshots` + optional `snapshots` read (approved internal wiring, `withUser` RLS).
- `playwright.config.ts` — added `HISTORICAL_FIXTURE=1` to e2e webServer env (opt-in demo).

## How to verify

```bash
npx pnpm --filter @office/server exec tsc --noEmit -p tsconfig.json
npx pnpm --filter @office/server exec eslint src --max-warnings 0
npx pnpm --filter @office/server exec vitest run src/ask/v2 --reporter verbose
HISTORICAL_FIXTURE=1 V2_ENABLED=1 npx pnpm exec playwright test e2e/historical-ask-panel.spec.ts --project=chromium
# or manual panel: HISTORICAL_FIXTURE=1 V2_ENABLED=1 pnpm dev → http://localhost:5173/?name=Maya → ask 1–6
```

## Remaining first-release blockers and checks not run

- **Real-DB snapshot/coverage verification:** `PostgresRepo.snapshots` exists (reviewer, `withUser`, workspace predicate) but not exercised against real Postgres (`pnpm db:start` + `withUser` RLS + `valueAsOf` with `history_snapshots` vs field-history, `coverageFor` earliest `captured_at` vs audit). `InMemory` covers local demo; leave real-DB freshness/snapshot checks open.
- **Initial capture:** No `initial snapshot` on project creation; first query before `2026-10-10` honestly abstains. Document vs seed if product wants.
- **Live two-user freshness:** `pnpm test:e2e` full `demo.spec.ts` + historical on real Postgres + Supabase auth (HANDOFF slot) — not run (local in-memory demo only).
- **No paid calls:** `docs/benchmarks/v2/*` ledger still `60/$6` (from prior), no new `meta-live` calls in this milestone.

## Next

- `pnpm db:start` + `Postgres` historical variant (real `history_snapshots` + `audit_log` with `table_name`/`row_id`/`workspace_id` scope).
- Optional UI date picker for `asOf` (currently phrase only).
- V2-G2 review; do not declare first-release complete from unit/browser alone.
