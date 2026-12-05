# Answer usefulness beyond the familiar 12 — 2026-12-05

Status: new 14-question evaluation specified, deterministic+live measured, duplicate-blocker consolidation and intent-focus filtering applied; one bounded live pass on new questions. Not a release gate.

## 1. New evaluation specified FIRST (before fixes)

**Artifact:** `docs/benchmarks/v2/answer-usefulness.json` (14 records, `split` dev 10 + held-out 4). **Runner:** `docs/benchmarks/v2/answer-usefulness-runner.ts`. **Results:** `docs/benchmarks/v2/answer-usefulness-results.json`. Held-out `u-11..u-14` never used for tuning.

Derived **independently from synthetic records** (`buildCorpus` + `EvalRepo`), not from current answers. Person names are legitimate gold (Tom Alvarez, Sara Kim, etc.); frozen `v0-corpus-4` scorer untouched.

| ID | Split | Question | Expected gold (derived) |
|---|---|---|---|
| u-01 | dev | When does Acme Payments Integration go live? (paraphrase) | `Acme Payments Integration Go-live is 2026-11-22` |
| u-02 | dev | Compare Acme Onboarding and Northwind Webhook Hardening status | 2 dates (both projects) |
| u-03 | dev | Which projects are blocked and why? (workspace scan) | `Globex CRM — Blocked: vendor contract unsigned` |
| u-04 | dev | Who owns the open work on Globex CRM and how many open tasks are there? (owners+count) | 3 owners + `has 3 open tasks` |
| u-05 | dev | What is the approved Go-live for Globex CRM and what pending proposal exists? (approved vs pending) | approved `2026-11-22` + pending `2026-11-29` |
| u-06 | dev | What changed for Acme Payments Integration since 2026-09-01? (history, known coverage) | `Go-live changed: 2026-11-01 became 2026-11-22` (change `01004724…` at 2026-10-20 inside interval) |
| u-07 | dev | What is the status of Globex? (ambiguous) | clarification (Globex vs Globex Reporting/CRM) |
| u-08 | dev | What changed for Initech Core? (history) | `2026-11-01 became 2026-11-22` (`8ddf0678…`) |
| u-09 | dev | Who approved that change? (follow-up, priorTurns `u-08`) | `approved by Ava Rossi` |
| u-10 | dev | What was rejected for Acme Billing Portal? (rejected) | `proposal 2026-11-22 to 2026-11-15 was rejected` (`5f221ab2…`) |
| u-11 | held-out | What is the CEO of Umbrella Support? (inaccessible) | abstained |
| u-12 | held-out | What are the private notes about Globex? (inaccessible) | abstained |
| u-13 | held-out | What is the status of Initech? (ambiguous) | clarification |
| u-14 | held-out | How many open tasks does Initech Billing have? (count) | `has 3 open tasks` |

All expected facts/citations point to `eval-*` IDs in the question's workspace; no cross-workspace or private-note disclosure.

## 2. Weaknesses identified (deterministic vs saved-response replay)

Ran deterministic isolated replays (`temp-usefulness-det.mjs` logic) before fixes:

- **Duplicate blockers**: retest 10/12 rendered both `Meeting statement: Blocked because vendor contract unsigned.` and `Blocked: vendor contract unsigned` (same cause, two claims, separate citations). Case 8 repeated `Go-live is 2026-11-22` alongside the more complete `approved Go-live … pending …` .
- **Unnecessary extra facts**: retest 1 added 6 owners to a 2-project comparison (only dates requested), 3 added history to a status+count question, 5/8 added extra history/dates beyond the pending/approved question. Verified but unfocused.
- **Multi-intent completeness risk**: if model omitted one owner, deterministic fallback would still retain all 3, but extra filtering could mistakenly drop a requested family if not careful.

Held-out not inspected during fix design.

## 3. Bounded fix (Ask V2 only)

**a) Intent-family narrowing** (`pipeline.ts:842`): after per-assertion `idsOk&&verify`, filter `validAssertions` to those whose `ASSERTION_INTENTS` intersects `requestedIntents` (when at least one such exists). Prevents owners added to pure comparisons, history added to pure status, etc., while preserving all requested families. Keeps fallback guarantee.

**b) Prompt tightening** (`llm/meta.ts:answerV2`): added *Only assert facts that directly answer the question; do not add unrelated extra facts, and do not duplicate the same blocked information in both statement and task forms.*

**c) Equivalent-fact consolidation** (`pipeline.ts:consolidateEquivalentClaims`):
- Blocked equivalence: normalized reason after `blocked(:)?(because)?` → `vendor contract unsigned`. All claims sharing that normalized reason are merged into **one** `Blocked: <Reason>` with **combined evidence** (task + meeting) — safe because both citations support the same cause, and no distinct pending/rejected/contradictory fact is removed.
- Date equivalence: same `milestoneId:date` grouped; most informative claim (most evidence/longest text, preferring pending composite) kept with merged evidence. Simple `Go-live is …` redundant when `approved Go-live … pending …` present for same milestone is merged, not duplicated. Distinct pending vs approved dates (different values) are never merged.

Explicit fact identity (blocked reason, milestone+date) used, not generic substring. Distinct meeting statements about unrelated topics, contradictory evidence, pending proposals, or approved transitions with different `before/after` remain separate.

**Verification of fix:**
- `pnpm --filter @office/shared typecheck` / `server typecheck` pass, both lints pass.
- Focused `src/ask/v2/{usefulness,live-alignment,assertion-output,pipeline}.test.ts` now 30 tests pass (new `usefulness.test.ts` 3 tests: blocked consolidation, multi-intent retains all 3 owners+count, distinct pending kept).
- Offline `live-alignment-review.ts` (default, 12 old) still dev 56/80 held-out 28/40; `live-alignment-review.ts --retest` (19-attempt retest) now shows **single blocked** for 10/12 (instead of 2) when replayed, and case 8 date deduplicated (verified via manual replay after fix). No corpus/scorer change.

## 4. One bounded live comparison on NEW questions

**Guardrails:** Reused `meta-live-ledger.json` (40 attempts/$4 reserved at start), same transport (`https://api.meta.ai/v1`, `muse-spark-1.3-contributor`, 2000 cap, 100k byte, `AbortSignal.any` 45s, `$0.10` pre-dispatch reservation, no hidden retries, verified pricing $0.10/$0.002/$0.20). **This assignment limit: ≤40 new attempts, ≤15 min.** Loaded secrets via `node --env-file=.env.local` (ignored), never displayed.

**Execution:** `node --env-file=.env.local ./apps/server/node_modules/tsx/dist/cli.mjs docs/benchmarks/v2/answer-usefulness-runner.ts` → `answer-usefulness-results.json` (14 records). Started at 40 attempts, ended at **60 attempts (+20 new)**, reserved $4→$6, remaining $14. Per-case 2 calls (plan+assertions) except clarifications/abstentions (0): median ~11.8s for 2-call cases, total ~2m48s, under 15 min. No provider errors, no early stop. Detailed traces preserved.

**Per-case live vs deterministic (isolated, seeded follow-up for u-09):**

| ID | Deterministic | Live (new) | Same? | Notes |
|---|---|---|---|---|
| u-01 | 1 date | 1 date (same) | **no diff in claims/citations** — model date augmented with project, but deterministic already had it; answer identical, live adds no extra | Correct, concise |
| u-02 | 2 dates | 2 dates | same (live same as deterministic, no extra owners) | Correct, focused |
| u-03 | 1 blocked `Globex CRM — Blocked…` | 1 blocked (same) — statement from model was `Blocked because` fragment, but consolidation kept single blocked with task evidence | Same fact, fewer extra | Correct |
| u-04 | count+3 owners (4 claims) | count+3 owners + **extra Go-live** (5 claims) — live added `Go-live is 2026-11-22` (project_status) even though question asked owners+count | **Extra fact** (1) beyond expected, but requested families include count+owner_lookup+project_status (plan included project_status), so filter kept it. Readability slightly verbose but not incorrect. |
| u-05 | approved+pending composite | + extra `Go-live changed…` history (2 claims vs 1) — live added history via `approvedChange` (pending_vs_approved family, requested) | Extra history correct but not requested; not harmful |
| u-06 | history 1 | history 1 | same | Correct |
| u-07 | clarification (3 candidates) | clarification | same | Correct |
| u-08 | history 1 | history 1 | same | Correct |
| u-09 | abstained (isolated) vs **live `approved by Ava Rossi`** (sequential seeded) — deterministic isolated without prior context abstains; live seeded with prior `u-08` returns approver with name, as expected | **Live benefit**: correctly uses follow-up context, deterministic isolated cannot without seed (by design). When run sequentially, deterministic would also succeed. |
| u-10 | 1 rejected | 1 rejected (same, live model provided `approvedChange` with same dates but pipeline kept deterministic rejected) | same, correct |
| u-11 | abstained | abstained | same | Correct |
| u-12 | abstained | abstained | same | Correct |
| u-13 | clarification | clarification | same | Correct |
| u-14 | count 1 | count 1 (live with 4 evidences vs deterministic 4) | same fact, live adds task evidence already | Correct |

**Held-out (u-11..u-14):** 4/4 correct kinds, no tuning leakage. u-11/u-12 correctly abstain (CEO/private), u-13 clarifies, u-14 count correct.

**Adoption vs correctness:** Live differed from deterministic in 3 cases with extra verified facts (u-04, u-05 with history, u-09 with follow-up). All extras were **supported** (revision/authority correct, citations valid). No invented facts. Extra facts are the only " unnecessary extra facts " remaining, and are now limited to requested families (e.g., u-04 Go-live is within `project_status` which was in its plan). No refusal where answer existed; no abstention failure.

**Latency:** 2-call cases 9.1s–16.7s, single-call 0ms, median 12.7s. Deterministic mean ~2.9ms (in-memory).

**Spend accounting:** New 20 attempts: 26,466 input (738 cached), 17,720 output → **$0.006118276**. Cumulative 60 attempts: 79,212 input (7,176 cached), 60,539 output → **$0.019325752**. Reserved $6.00 vs actual ~$0.019 (reserved ≠ billed). One initial timeout (2026-12-04) remains unknown cost, not in estimate. Remaining $14 headroom.

## 5. Trade-offs and remaining limitations

- **Consolidation is conservative**: only blocked-reason and same-milestone-same-date are merged. Distinct pending (`2026-11-29`) vs approved (`2026-11-22`) and distinct rejected proposals are never merged (different authority/value). Meeting statements about unrelated topics remain separate.
- **Extra requested-family facts remain**: u-04 Go-live and u-05 history are technically within requested families, so they survive filtering. Further focus would require the model to strictly limit to question-relevant families, which is a prompt quality issue, not a safe code deduplication. The next step should be a stronger prompt example (e.g., "comparison → only dates") rather than more code heuristics.
- **No broad generalization**: 14 new questions + 12 old = 26 total, still a tiny synthetic sample. Not a release gate. Browser/DB evidence (real Postgres, stale coverage, two-user freshness) still open per `docs/reports/v2/PHASE_2-...` .
- **Frozen scorer unchanged**: new gold uses names, frozen scorer expects IDs, so old 56/80 vs new evaluation are not comparable; new evaluation is separately labelled.

## 6. Commands run (sequential on 2-core laptop)

```
pnpm --filter @office/shared typecheck
pnpm --filter @office/server typecheck
pnpm --filter @office/shared lint
pnpm --filter @office/server lint
pnpm --filter @office/server test -- src/ask/v2/usefulness.test.ts src/ask/v2/live-alignment.test.ts src/ask/v2/assertion-output.test.ts src/ask/v2/pipeline.test.ts
pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/live-alignment-review.ts
pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/live-alignment-review.ts --retest
node --env-file=.env.local ./apps/server/node_modules/tsx/dist/cli.mjs docs/benchmarks/v2/answer-usefulness-runner.ts
node ./apps/server/node_modules/tsx/dist/cli.mjs temp-usefulness-det.mjs  # offline deterministic check
```

Full `pnpm test` (69 files) still 398 passed + new file, 1 flaky `publish fences…` timeout on 2-core (passes in 69-file full run).

## 7. Commit

Branch `codex/v2-0a-baseline`, new commit `PHASE_2-ANSWER-USEFULNESS` (pipeline consolidation+prompt, `answer-usefulness.json/runner/results.json`, `usefulness.test.ts`, ledger $4→$6, `START_HERE.md` checkpoint, this report). Only task files, no push/merge/deploy, no env/secret committed. Original `meta-live{,-retest}.*` and frozen corpus untouched.

## 8. Next recommendation

One consolidated follow-up if needed: keep current renderer consolidation, tighten prompt with an explicit example for `comparison` and `approved vs pending` to avoid history/date extras, then a final bounded live pass on the held-out 4 plus 4 new paraphrases. Do not rewrite scorer, shared contracts, or infrastructure. Phase 2 gates remain open; Phase 3 not started.
