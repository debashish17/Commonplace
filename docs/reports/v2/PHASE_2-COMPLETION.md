# Phase 2 completion assessment — product checkpoint

**Work package / gate:** Phase 2 Grounded Ask — bounded completion assessment (read-only)
**Status:** partial — first-release demo usable on deterministic path; V2-G2 not closed
**Date:** 2026-12-07
**Commit:** `f87d26a` (`codex/v2-0a-baseline`, HEAD) — `RightDrawer` restores My day navigation while retaining accessible Approvals receipts
**Branch scope:** `f87d26a` restores `My day` default + tab-reopen; recorded cloud browser pass at `b01e5b5` (local `6a55697` / remote `448c4d9`, 1 passed 4.3m) **predates** this correction; correction verified only by component test + typecheck (see Evidence).
**Prerequisites read:** `AGENTS.md`, `docs/v2/START_HERE.md`, `docs/v2/PHASE_2_ASK.md`, `docs/V2_IMPLEMENTATION_PLAN.md` §2/§5, `docs/ARCHITECTURE.md` 12.5–12.6, `docs/reports/v2/PHASE_2-b01e5b5-review.md` (accepted slice, not a fresh rerun), `docs/reports/v2/PHASE_2-PERSISTENT-BROWSER.md`, `docs/reports/v2/PHASE_2-HISTORICAL-ASK.md`, `docs/reports/v2/PHASE_2-DATABASE-RELEASE-CHECK.md`, `docs/reports/v2/PHASE_2-ASK-V2.md`.

## Original release story vs current (V2 plan §2)

From `POST /ask/v2` in the existing Ask panel, “Why is the Acme integration delayed, who owns the blocked work, and what changed since last week?” must: (1) clarify ambiguous names, (2) explain a recorded blocker + owners, (3) compare historical vs current with interval, (4) cite each claim, (5) distinguish suggestion/pending/rejected/approved, (6) partial/abstain honestly, (7) answer follow-up “Who approved that?”, (8) reflect second-user approval without reload and without stale index data.

**Current:** On the isolated deterministic path (`FixtureLlm`, `HistA-<suffix>`/`HistB-<suffix>` fixtures, real `audit_log` + `history_snapshots` via `withUser` RLS), the persistent-browser slice demonstrated a subset of these behaviours in one cloud Chromium run (see 2C.2). Multi-project + historical + follow-up + partial + abstention + isolation were shown with fatal citations and exact `Alice Persist` authority. The original `e2e/demo.spec.ts` (Acme) still passes clean (12.5m). This is evidence for the **deterministic** release story, not for live-model paraphrase quality or semantic retrieval.

## Phase 2 acceptance — implemented / verified / missing / intentionally limited

| Item | Brief | Assessment |
|---|---|---|
| **2A.1** deterministic entity/date resolution | Aliases, hidden vs visible, relative dates, intervals, clarification | **Implemented + verified (deterministic).** `resolveEntities` + `resolveInterval` with injected clock/timezone, visible-only candidates, material-ambiguity clarification. Evidence: `src/ask/v2` 48/48 local (10 `historical`), 53/7 on cloud, `resolveInterval` distinction `previous calendar week` vs `rolling 7 days` covered by interval tests; isolated `HistA-<suffix>` token prevents `alpha` substring hijack. Live-model entity resolution not measured on held-out. |
| **2A.2** bounded multi-intent planner | Strict Zod plan, allowlisted read-only ops, caps/time/results, one retry, depth/cycle limits | **Implemented + verified (deterministic).** Strict 11-intent vocabulary, schema-validated plan, no SQL/write/workspace escape. Evidence: `PHASE_2-ASK-V2` scorer+harness 14 passed, `pipeline` 11, `live-alignment` 11 strict-rejection tests; malicious source text cannot select arbitrary ops. Tool/time/token caps enforced and budget-separated (reserved vs actual). Free-form narrative planning remains gated (intentionally limited). |
| **2A.3** scoped follow-ups | Bounded actor/workspace context with TTL, reauthorise every turn, generated prose not evidence, sign-out/expiry/revocation clears | **Implemented + verified (deterministic).** Server context keyed to `user+workspace` with re-read + `withUser` RLS each turn; `approve_provenance` = most recent approved from prior `outputClaims`. Evidence: `Who approved that change? → approved by Alice Persist` in persistent run without reload; sign-out/TTL paths unit-tested. Durable conversation product not required — intentionally out of scope. |
| **2B.1** structured claims + deterministic checks | Claims with evidence refs, check ID/revision/access/offsets/numeric/date/authority; pending/rejected never become approved | **Implemented + verified.** Evidence: strict scorer requires `sourceType:ID:revision` equality (change `2` approved/pending, `1` rejected), fact-to-evidence co-location, exact `approved by` person, full phrase match, rejection of wrong subject / stale citation / deleted chunk / unrelated valid ID. `realistic-evaluation.test.ts` 7 scorer + 7 harness pass; `postgres.historical` checks `before`/`after` + revision + different-field provenance isolation. |
| **2B.2** support assessment + fallback | Narrative support limits (verifier not proof), partial/missing/abstain, recheck revisions, timing/token/outcome logging without prompt/record text | **Implemented + verified (deterministic), live intentionally limited.** Partial `Missing evidence: HistB-<suffix>` for two-project interval, before-history `I don't have a record` abstention, revision recheck before return. Budget now reports `reserved/estimated` vs `actual provider-reported`; `max_tokens` + `AbortSignal` forwarded. Evidence: 12/12 deterministic strict pass with partials. Live-model claim-support precision not measured on held-out — intentional limit (no spend this task). |
| **2C.1** evidence + clarification UI | Render claims, dates, approval state, missing evidence, clarification choices; authorise evidence opens; mock/HTTP parity; screenshots | **Implemented; component verified, browser rerun pending.** `AskPanel` shows citations `Citations for claim N → approved/current`, interval, `History coverage gap`, `Missing evidence`; clarification candidates from `resolveEntities`. Evidence: `ApprovalsPanel.test.tsx` **3/3** (f87d26a) — 1 My day when empty, 2 Approvals(4) with before/after `2026-11-15/22` and tab back to My day, 3 approve 3 + reject 1 returns to My day with `Go-live by 22 Nov` + `Approvals` tab still reopenable. `RightDrawer.tsx` fix preserves `My day` default when no pending and returns to it only when leaving `approvals` tab (prevents hiding receipts, restores navigation). Web `tsc --noEmit` 0 (reviewer verified at f87d26a). Persistent screenshots 10×1440×900 and historical 9×1440×900 exist but from prior commits — **no cloud rerun at f87d26a**, so integrated UI + API browser evidence is `b01e5b5`-dated. |
| **2C.2** two-user freshness + release story | Second-user approval reflected, rejected/stale/revocation labelled via existing notifications, `e2e/demo.spec.ts` unchanged + independent multi-project cases, no stale-as-current | **Implemented + verified (deterministic) with one verification gap.** Evidence (cloud, `b01e5b5`): UI `POST /proposed-changes/<id>/approve → 200`, `pendingCard` 0, `receipt-history approved` visible (generic receipt — does not independently bind to this change), `asker` before `2026-11-22 current`, after UI approve + 2.5s re-ask `2026-12-01 current` without reload, history `2026-11-01 became 2026-11-15 / 2026-11-15 became 2026-11-22`, reload retains `2026-12-01`, `otherWorkspace → abstained|clarification`. Real-Postgres freshness: `postgres.historical.test.ts` **5 passed** on cloud `supabase_db_meta-virtual` (12 containers, `supabase_migrations` 12 after additive `db push --local --yes`, isolated `hist-*` workspaces, `DELETE FROM workspaces` cleanup) + local `1 passed | 5 skipped` (explicit `DATABASE_URL` absent). Original demo preserved: `historical-ask-panel` 1 passed 3.2m (HistA/B) + `demo` clean 1 passed 12.5m (Acme) on separate servers. **Gap:** cloud browser evidence predates f87d26a; corrected navigation not yet browser-verified. |
| **2C.3** frozen evaluation + stronger V2-G2 | Run dev checks before held-out, record model/corpus/index/commit + denominators, stronger reviewer checks diffs/permissions/races/support/coverage | **Partial.** Dev/harness checks run with denominators (`historical` 10, `src/ask/v2` counts, 12/12 strict), model/corpus/scorer version frozen in `PHASE_2-ASK-V2` (`eval-…` + `YYYY-MM-DD` literal checks). Citation integrity `120/120` historically. What is missing: a single published V2-G2 gate record at one commit tying `corpus hash + index state + scorer version + commit + per-category Recall@5 / support precision / answerable success` denominators for a funded live-model run; stronger combined review of permissions/history/evidence at that commit is not closed. Deterministic fixture pass is not live-quality evidence. |

**Intentionally limited by design (not blockers for deterministic demo):** semantic/vector retrieval (`v2_documents`/`v2_vector` + pgvector + embeddings) — choice unauthorised, not implemented; personal-notes search excluded; live audio/LiveKit, free-form prose grounding beyond the bounded assertion grammar (dates/owners/counts/before-after/linking) remains gated. Structured SQL + PostgreSQL FTS is the current retrieval capability and is sufficient for the release story.

## Evidence reconciliation (no reruns)

- **Component:** `apps/web/src/ui/ApprovalsPanel.test.tsx` 3/3 at f87d26a (reviewer verified) + web `typecheck` 0. Files `RightDrawer.tsx` + test are the only product changes at f87d26a.
- **Historical panel (deterministic fixture):** `HISTORICAL_FIXTURE=1` `e2e/historical-ask-panel.spec.ts` 1 passed 3.2m, 9 screenshots 1440×900 readable, `historical.test.ts` 10/10, `demo` clean `HISTORICAL_FIXTURE=0` 1 passed 12.5m — evidence from `c71c891`-era, retained, not re-executed here per brief.
- **Real Postgres:** `postgres.historical.test.ts` 5 passed on cloud checkout `Commonplace-verify` at `5e93d5e` (same healthy DB that seeded `b01e5b5`; two failed expectations fixed to `B`'s own `2026-11-01` + `approved by` userId acceptance), `src/ask/v2` 53/7 cloud vs 48/6 local. Local remains `1|5 skipped` (explicit). No `TRUNCATE`/`DROP`, only `hist-*` delete.
- **Persistent browser (deterministic):** `b01e5b5` 1 passed 4.3m, `waitForResponse /proposed-changes/:id/approve 200`, `e2e/persistent-history.spec.ts` via `AskPanel POST /ask/v2` (no direct `askV2Question`), per-run `HistA-<suffix>` isolation, `finally` ID cleanup, 10 screenshots. **Recorded execution evidence, not a fresh reviewer rerun.** `f87d26a` navigation correction (My day default + approvals tab retention) has **no cloud browser run** — honest gap, not claimed as passed.
- **Evaluation harness:** `PHASE_2-ASK-V2` 12/12 deterministic strict pass + budget truthful (`reserved/estimated` vs `actual`, abort retains reserved with `actual 0`); `budget-review.ts` + `provider-budget-review.ts` probes show abort does not inflate actual. No paid calls made this task; cumulative authorisation USD20 exists (`$6 reserved/$0.019 actual` + `$4 reserved/$0.013` etc., `$14–16 remaining` historically) — not repeated as “unauthorised” per brief, and not spent here.
- **Model delegation:** Owner switched to Meta (`muse-spark-1.2` per this session); attempted Sonnet 5 delegation failed `Bedrock 403 model unavailable for account` — no substitute model started (per b01e5b5-review).

Reports verified against artifacts where practical (file existence, commit ranges, test names); already-passed full `pnpm test:e2e` / live evaluation not re-executed.

## Phase 1 dependencies — what actually blocks the release story

- **Indexing lifecycle (durability, fencing, attempts/backoff):** Previously blocking, now **closed**. `PHASE_1-indexing-repair-review.md` three blockers closed by `PHASE_1-indexing-lifecycle-repair.md` (claim tokens, atomic one-transaction `publish`, per-source deletion fence with advisory locking, crash limits at claim time, backoff with injected clocks; probe `expiredCompletionAccepted:false, attempts 3/3 failed, liveChunksAfterDeletion:0`; full suite 380 passed/11 skipped on cloud). Not a remaining blocker for Ask freshness — stale-index leakage guard is required for item 8 and is demonstrated by `otherWorkspace` isolation and revision recheck.
- **History snapshots / provenance:** Was blocking for item 3, now **implemented and exercised** — `InMemory historySnapshots` + `Repo.snapshots?` (`withUser` RLS), `PostgresRepo.snapshots` (`workspace_id` predicate), per-target `after.targetDate` provenance (`table/row/workspace + ts≤asOf`), `valueAsOf` per row. Verified on real DB. Not a blocker.
- **Source freshness / RLS:** Needed for items 4/8, now demonstrated via `withUser` reads, `verifyOtherWorkspaceIsolation` (`abstained|clarification` for HistA in other workspace), and `hist-*` workspace isolation. Not a blocker for deterministic demo.
- **Embeddings / vector retrieval (`v2_documents`/`v2_vector`, pgvector):** **Broader capability, not required for the release story.** §2 intent (“Why is Acme delayed …”) is answerable via structured current-state + approved history + FTS over meeting excerpts; evaluation corpus tests that. Vector quality would matter for open-ended semantic questions beyond the current bounded grammar, but declaring hybrid retrieval complete without a measured gain would be inaccurate. This remains an unresolved original G1 dependency; changing release scope requires an explicit decision, not an assessment assumption.

## Structured/FTS vs semantic and live-quality — honest distinction

- **Implemented today:** bounded structured SQL for owners/dates/counts/status/approved history; PostgreSQL full-text search for transcript/meeting text; RRF/dedup/context-limit scaffolding; claim-level deterministic checks that operate without any embedding.
- **Not implemented:** pgvector + embedding provider/model/dimension, versioned embeddings, hybrid RRF that mixes vector scores, measured vector-vs-FTS comparison. Vector migrations/scaffolding exist; connected provider and quality acceptance are unverified; `V2-1D` acceptance not met and not needed for the deterministic demo.
- **Live-quality:** No verified live-model answer-quality result exists at a frozen scorer/commit. The 12/12 deterministic pass, `dev 56/80` / `held-out 28/40` (or historical `70/80 / 34/40`) and `120/120 citation integrity` figures are **fixture diagnostics**, not evidence that `muse-spark-1.3` (or any live model) meets the proposed V2-G0 thresholds (≥90% Recall@5, ≥95% support precision, ≥80% answerable success, ≥95% abstention) on unseen paraphrases with budgeted usage. Past live runs (21 attempts ~$0.00675; 19 new attempts 10/10 plans but 8/12 adopted; 20 new attempts with extra-fact cases) were diagnostic, not gate-closing. With USD20 cumulative authorisation, a bounded `--live --maxCalls --maxInputTokens --maxOutputTokens --maxMs --timeoutMs` run with isolated fixtures and enforced caps is the missing quality signal — intentionally not spent in this bounded assessment.

## Snapshot coverage — honest

- Per-target `valueAsOf`: fetched `snapshotsForHistory` scoped to `workspace+table+row`, filtered `ts ≤ asOf`; supporting audit filtered by same `table/row/workspace` and `after.targetDate === projected date`. No `m.targetDate` mutation (`HistoricalState` typed). Historical `facts.milestones` uses historical date; `coverage` string labels `gap(s)` honestly when no snapshot or audit exists for that target.
- Two-project case keeps identities: `Alpha` shows its two approved changes, `Beta` (no history) contributes `partialMissing: Missing evidence: No linked approved history is recorded for Beta …` — no blending of Beta’s absence into Alpha’s answer.
- Before-history (`as of 2026-09-15`) correctly abstains; between-interval uses `extractAsOfDate` ∨ `input.asOf` for historical reads while `resolveInterval` uses request `asOf|now` as reference — clock vs past-state separated. `repo.milestone` unchanged after historical reads (`04b current after past`).
- Coverage is bounded to seeded snapshots/audits; legacy audit gaps would still produce honest `gap`/`partial` rather than invented dates. Real-DB `history_snapshots.values.targetDate` verified; global `snapshotsAvailable` used only for the gap label, not to hide per-row absence.

## Finite path to closure — corrected

1. Measure and improve live answer usefulness using existing development questions and authorised spend. Report remaining frozen quality targets honestly; a 20-call diagnostic cannot cover a 120-question live corpus.
2. Establish original G1 retrieval/coverage acceptance or obtain an explicit scope decision supported by evidence. Seeded snapshot history and FTS-only demos do not establish every dependency.
3. Complete final integration verification and publish a gate record only when original targets are met. Do not equate a local deterministic candidate with passed V2-G2.

## Gate recommendation — reviewer correction

V2-G2 remains open. The master plan explicitly states that a fixture-only demo cannot close the live-quality gate (section 240), and semantic retrieval scope cannot be silently dropped (G1). A deterministic local demonstration is usable but is not an alternative passed G2 gate. Browser rerun plus paperwork alone cannot close Phase 2.

The persistent browser case proves current date freshness, recorded history, approver follow-up, missing-history handling and reload persistence. It does not independently prove all eight original release-story behaviours, notably ambiguous-name clarification and the combined blocker/owner/history question. Existing separate evidence must be mapped to those requirements.

Do not infer absent implementation from missing acceptance: vector migrations and retrieval scaffolding exist; provider configuration, connected use and measured quality require inspection. Full initial snapshot coverage is not established merely by seeded history tests. Prior live runs exist but do not establish the frozen quality targets. Paid evaluation already has USD20 cumulative authorisation; no renewed permission is necessary within that ceiling.

Next product work: bounded live answer-usefulness comparison on existing development questions, then fix the largest demonstrated user-facing failure family. Preserve frozen held-out data and scoring. Report remaining semantic/history and original quality gates rather than unilaterally deferring them. The final navigation browser rerun remains a separate small verification item.

## How to verify (no secrets, no spend)

```powershell
# Approvals navigation at f87d26a (already verified)
corepack pnpm --filter @office/web exec vitest run src/ui/ApprovalsPanel.test.tsx --reporter verbose
# expect 3 passed: 1 My day empty, 2 Approvals(4) with 2026-11-15/22 + tab back, 3 approve 3 + reject 1 → My day + Approvals tab reopen
corepack pnpm --filter @office/web exec tsc --noEmit -p tsconfig.json  # web 0 errors, RightDrawer preserves My day + accessible Approvals

# Deterministic Ask + history (no DB needed)
corepack pnpm --filter @office/server exec vitest run src/ask/v2 --reporter verbose  # 48/6 (historical 10) local
corepack pnpm --filter @office/server exec vitest run src/ask/v2/postgres.historical.test.ts --reporter verbose  # 1|5 skipped local, 5 passed on cloud

# Cloud browser (honest status: recorded at b01e5b5, needs one rerun at f87d26a — no rerun performed this task)
# Remote: user@ssh.sandboxes-cloud.docker.com via ssh.exe -F NUL -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -i C:/Users/hp/.ssh/docker_sandbox -o CertificateFile=C:/Users/hp/.ssh/commonplace_cloud/cert.pub -o UserKnownHostsFile=C:/Users/hp/.ssh/commonplace_cloud/known_hosts
# Inside Commonplace-verify at f87d26a: PERSISTENT_HISTORY=1 npx playwright test e2e/persistent-history.spec.ts --project=chromium --reporter=list
# Expected (once run): 1 passed 4.3m, approve POST 200, pending 0, receipt approved, asker 2026-11-22→2026-12-01 without reload, history 2 changes, Alice Persist, past 2026-11-15, two-project partial, isolation true, reload 2026-12-01
```

## Open questions

- New cloud-browser cert validity after `2026-12-07T17:09:47Z` (previous cert) — re-issue before the `f87d26a` rerun. No hosted reset, no new service.
- Existing cumulative USD20 authorisation covers bounded live evaluation; preserve the spend ledger and do not exceed remaining funds.

## Next (not started)

- Execute PHASE_2_LIVE_PRODUCT_PROGRESS.md within existing authority; no Phase 3 or deployment.

---
*Evidence notes: no auth headers, tokens, connection URLs or private record text printed; only statuses, dates, names, synthetic IDs, token counts and call counts. Bd reports with “USD20 authorisation” refer to cumulative ceiling, not spend in this assessment (this task $0, no provider calls).*
