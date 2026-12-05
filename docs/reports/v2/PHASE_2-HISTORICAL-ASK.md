# PHASE_2-HISTORICAL-ASK — trustworthy historical Ask V2

**Branch:** `codex/v2-0a-baseline` — commits `373b036` → `HEAD` (this report)  
**Status:** **partial** — usable product milestone, not first-release complete  
**Prerequisite:** `PHASE_2_HISTORICAL_ASK.md`, `AI_FOCUS_HANDOFF.md`, `PHASE_1_MEMORY.md` history tasks, `PHASE_2_ASK.md`, `V2_IMPLEMENTATION_PLAN` §2/4/5, `ARCHITECTURE.md` 12.5–12.6, review `PHASE_2-51bdf66-review.md`  
**Owner instruction:** `PHASE_2_PRODUCT_DEMO.md` — visible progress, finish material integration, demonstrate through existing AskPanel, no paid calls / no cosmetic loop

## Done

- **Snapshot storage & reads:** `InMemoryRepo` now stores `workspaceId` in `historySnapshots` and exposes `Repo.snapshots?(claims)` (optional, filtered by workspace). `PostgresRepo` still writes `history_snapshots` but has **no read path** — documented as remaining. `pipeline.ts` fetches `snapshots` when `asOf` is explicit and passes them to `valueAsOf(..., snapshots, claims)` instead of `[]`. When no snapshots, it falls back to bounded audit-only field history and labels it honestly.

- **No mutation of live records:** Removed `m.targetDate = h` and `(m as any)._unknownAsOf`. Introduced `HistoricalState = {date, evidence, provenance} | null` per milestone in `historicalByMilestone: Map<string, HistoricalState>`. `buildClaims` receives this map and `snapshotsAvailable`. Past-then-current questions verified not to alter `repo.milestones` (test `past → 2026-11-15, current → 2026-11-22, repo still 2026-11-22`).

- **Typed projections & honest coverage:** `valueAsOf` with real snapshots returns ` {targetDate}` plus supporting approved audit (revision/actor) or snapshot. Historical claims now cite `change` (approved) or `milestone` (snapshot) with correct `revision`/`authority`/`approverName`, not just appended text. `facts.milestones` uses historical date for `verifyRelational`. `coverage` adds gap `"field-history fallback: no snapshot for initial capture, audit patches only"` when `snapshotsAvailable===false && asOfDate`.

- **Reference-clock distinction:** `explicitAsOf = extractAsOfDate(question)` (`as of|on YYYY-MM-DD`). `rawAsOf = explicitAsOf ?? (input.asOf && past-tense ? input.asOf : null)`. `reference = input.asOf ?? now` for `resolveInterval`. Prevents `"What is the go-live now?"` with a reference clock from being misread as past.

- **Follow-up ambiguity:** `approve_provenance` now semantics: *most recent approved/rejected change from previous answer's claims* (`outputClaims`-derived `changeIds`, not raw `collected`). Sorts by `audit.ts` desc, reports all tied at same `ts` (multiple claims) instead of silently picking last array item. `revision` now from `audit.revision`.

- **Per-project gaps & cites:** `history_change` already handled multi-project with `project` evidence and `partialMissing` per project. `rejected_proposal` revision fixed (`row?.revision ??2`) and multi-project branch added. Comparison `asOf` also uses historical map.

- **Tests:** `historical.test.ts` 10/10 pass (current go-live, past between approvals, before-capture abstains, interval history approved-only, follow-up Bob, rejected isolation, per-project Beta gap, cross-workspace Gamma leak, invalid date, two-project identities). Mutation check `past→current` passes. Total focused `src/ask/v2` 48/48. `pnpm --filter @office/server exec tsc` and `eslint src --max-warnings 0` pass (one targeted `ProposedChange` fix, one optional `snapshots?`).

- **Panel/route:** Existing `/ask/v2` route and `AskPanel.tsx` already render `answer`, `claims` with `authorityTag`, `interval`, `coverage.gaps`, `missing`. No scene redesign, no new dependency. `AskPanel` sends `question` + `priorTurns`; `asOf` comes from explicit phrase in question (no UI date picker — scope of report). Demo preserves Acme fixture; `V2_ENABLED` gating unchanged.

## How the owner can try it (local, no paid calls)

```bash
pnpm install
pnpm --filter @office/server exec vitest run src/ask/v2/historical.test.ts --reporter verbose
# or full focused
pnpm --filter @office/server exec vitest run src/ask/v2 --reporter verbose
```

In code (InMemory mock, as tests do):

```ts
import { InMemoryRepo } from './apps/server/src/db/repo.js';
import { askV2Question } from './apps/server/src/ask/v2/pipeline.js';
// 1. Current deadline, blocker, owner
await askV2Question({ repo, claims, question: 'What is the go-live for Alpha?' });
// → "Alpha Go-live is 2026-11-22"  claims: project+milestone current, coverage reliableFrom

// 2. Past date with supporting history (explicit phrase, not reference clock)
await askV2Question({ repo, claims, question: 'What was the go-live for Alpha as of 2026-10-12?' });
// → "Alpha Go-live is 2026-11-15 as of 2026-10-12"  evidence: Change 000…001 approved by Alice (rev 2), project+milestone

// 3. Interval changes
await askV2Question({ repo, claims, question: 'What changed for Alpha between 2026-10-09 and 2026-10-21?' });
// → "Go-live changed: 2026-11-01 became 2026-11-15" + "2026-11-15 became 2026-11-22" (approved only)

// 4. Follow-up approver
await askV2Question({ repo, claims, question: 'What changed…?' });
await askV2Question({ repo, claims, question: 'Who approved that change?', priorTurns: ['What changed…?'] });
// → "approved by Bob" (most recent approved by audit.ts; if tied, both reported)

// 5. Before reliable history
await askV2Question({ repo, claims, question: 'What was the go-live for Alpha as of 2026-09-15?' });
// → kind: "abstained" ("I don't have a record of that.") — no snapshot/audit ≤ that date; coverage gap not overstated

// 6. Two projects, different coverage
await askV2Question({ repo, claims, question: 'What changed for Alpha and Beta between 2026-10-09 and 2026-10-21?' });
// → claims: "Alpha Go-live changed: …" ; missing: "No linked approved history is recorded for Beta in 2026-10-09 to 2026-10-21; …"
//   kind: "partial" — identities not blended, primary coverage not borrowed
```

Past→current safety:

```ts
const past = await askV2Question({ repo, claims, question: 'What was the go-live for Alpha as of 2026-10-12?' });
const curr = await askV2Question({ repo, claims, question: 'What is the go-live for Alpha?' });
// past 2026-11-15, curr 2026-11-22, repo.milestone still 2026-11-22
```

UI path: `pnpm dev` → open `http://localhost:5173/` → Ask the office panel → type the questions above → V2Result shows `answer`, expandable cites (`approved … approved by …`), `Interval …`, `History coverage has 1 gap(s).` when field-history fallback, and `Missing evidence: …` for Beta/per-project gaps. **Live two-user freshness unverified** (requires Postgres + two browsers + auth; not run).

## Evidence

- `git diff 373b036..HEAD --stat` — `apps/server/src/db/repo.ts` (snapshots storage + optional read), `apps/server/src/ask/v2/pipeline.ts` (projection, cite, clock, follow-up, coverage), `apps/server/src/ask/v2/historical.test.ts` (new), this report, `docs/v2/START_HERE.md` update.
- Focused checks: `vitest run src/ask/v2` 48 passed (6 files), `historical.test.ts` 10/10, `pipeline.test.ts` 11/11, `live-alignment` 11, `assertion-output` 7, `usefulness` 7, `usefulness-review` 1. `tsc --noEmit` 0, `eslint --max-warnings 0` 0 (server+shared+web).
- Mutation check: `debug-mutation` past 2026-11-15 → current 2026-11-22 → repo 2026-11-22.
- Before-capture: `valueAsOf(..., 2026-09-15)` null despite audits at 2026-10-10+; response `abstained` (honest, not fabricated).
- Historical claim evidence: `project` + `change` (rev 2, approved by Alice) for `as of 2026-10-12`, not bare current milestone.
- **Not run:** `pnpm test:e2e` (two-browser), Postgres cloud `history_snapshots` read verification, live provider calls (intentionally $0, ledger 60/$6 unchanged), screenshot capture (dev not started in CI).

## Deviations

- Made `Repo.snapshots` optional to keep `EvalRepo`/`PostgresRepo` compiling; InMemory implements, Postgres still needs read implementation (see Remaining). This is the minimal schema-accessor extension the brief allowed to be documented rather than silently broadened.
- `rawAsOf` now ignores bare `input.asOf` unless past-tense + explicit or phrase; callers sending only `asOf` without phrase get current answer (distinguishes reference clock). Previous code conflated them.
- Follow-up now may return **multiple** `approved by …` claims when tied at same `ts`; API shape allows multiple claims (no new contract). Single-change case unchanged (Bob).
- Kept `historical.test.ts` `/* eslint-disable any */` header for `InMemoryRepo as any` test harness; pipeline itself has no blanket disable (two targeted `ProposedChange` types instead).

## Files changed outside Owns

- `apps/server/src/db/repo.ts` — added `historySnapshots` storage + optional `snapshots(claims)` (owns `apps/server` Ask V2 + repo read interfaces per brief's "lead approves minimal internal server interface/wiring").

## Requests

- Approve `Repo.snapshots?` as optional internal read; Postgres implementation to follow (SQL below).
- No new dependencies/services, no `packages/shared` contract change.

## How to verify

```bash
pnpm --filter @office/server exec tsc --noEmit -p tsconfig.json
pnpm --filter @office/server exec eslint src --max-warnings 0
pnpm --filter @office/server exec vitest run src/ask/v2/historical.test.ts --reporter verbose
pnpm --filter @office/server exec vitest run src/ask/v2 --reporter verbose
# manual panel: pnpm dev  # then Ask the office questions 1–6 above
```

## Open questions

- Should `asOf` via API field without phrase be treated as historical when alone? Currently requires phrase or past-tense; otherwise it is a reference clock.
- For tied follow-ups (same `ts`), is multi-claim the desired product, or should it return `clarification`?

## Remaining release blockers and checks not run

1. **Postgres snapshot read:** `PostgresRepo.snapshots(claims): SELECT * FROM history_snapshots WHERE workspace_id=$1 ORDER BY captured_at` + `Snapshot` mapping; verify `valueAsOf` with real snapshots vs field-history gaps, and that `coverageFor` with `history_snapshots` earliest `captured_at` is start of coverage (not earliest audit). Migration already creates `history_snapshots`; no new migration needed, only read path.

2. **Initial capture completeness:** Seed an initial snapshot per milestone on creation (or document that first snapshot == first approval, so any query before that is honestly unknown). Do not fabricate.

3. **Multi-field record:** `valueAsOf` patches only `targetDate`; ensure callers never reconstruct a whole record from a single-field patch (current pipeline only uses `targetDate`, safe).

4. **Live two-user freshness:** `pnpm test:e2e` with two browsers + real Postgres + Supabase auth (slot per HANDOFF) — not run.

5. **Browser screenshot:** `pnpm dev` + `pnpm --filter @office/web screenshot -- --url "http://localhost:5173/" --out docs/screenshots/historical-ask.png` — not run.

6. **No paid calls:** Ledger still 60/$6, $14 remaining; no `docs/benchmarks/v2/*` ledger edit.

## Next

- Implement `PostgresRepo.snapshots` read + add `history.test.ts` Postgres variant (requires `pnpm db:start`).
- Add UI `asOf` affordance if product wants date picker (currently phrase-only).
- Gate V2-G2 review; do not declare first-release complete from unit tests alone.
