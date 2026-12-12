# Phase 2 2C.3 — retrieval measurement closed on dev, ranking fixed (G2 still not passed)

**Work package / gate:** V2-2C task 2C.3 (`docs/v2/PHASE_2_ASK.md` §2C.3), continuing the G2 assessment (`PHASE_2-G2-ASSESSMENT.md`)
**Status:** partial — the missing **deterministic dev Recall@5 measurement now exists and passes the ≥90% target per category** (after a general ranking fix in `ask/v2`); **V2-G2 is still not passed**. Live-model retrieval/support quality, held-out retrieval in this task, and human-labelled claim support remain unmeasured (see Limitations). No Phase 3 work done here.
**Base:** `e0634f6` (reviewer recent-changes + meeting-statement dedup fix) for the baseline measurement; final artifact recorded at head `005cff2` (owner Phase-3 docs commit, unrelated) with this task's working-tree changes. Reviewed diff is this task's commit on that base.
**Date:** 2026-12-12 · **Coder model:** Ember (`muse-ember-1.1`) only · **Provider calls:** 0 (keys cleared in-process for every run; no ledger edits)

Prerequisites read: `AGENTS.md`, `docs/v2/START_HERE.md`, `docs/v2/PHASE_2_ASK.md`, master plan `docs/V2_IMPLEMENTATION_PLAN.md` §5, `docs/reports/v2/PHASE_2-G2-ASSESSMENT.md`.

## What was missing

G2 (`PHASE_2-G2-ASSESSMENT.md` gate table): the established V2 runners called `scoreCase(..., retrievedTop5=[])`, so V2 Recall@5 was `0`/null **by construction, not a measurement**. The only published Recall@5 was the old pipeline baseline (dev mean 0.538 / 68 answerable cases, held-out 0.556 / 34).

## Observer (product change, `apps/server/src/ask/v2/pipeline.ts`)

- `AskV2Input.onRetrievedEvidence?` — optional callback receiving `{ evidence: [{rank, sourceType, sourceId, revision, authority}] }`.
- Emitted **once per retrieval path, before claim building and answer rendering**, with the actual authorised evidence collected for that request (claims-scoped repo/store reads only), deduped by `sourceType:sourceId`, first occurrence wins. Main path emits just before `buildClaims`; the approve-provenance follow-up path emits its re-read change evidence before `finishAskV2`. Requests that abstain/clarify before retrieval (excluded topic, clarification) emit nothing.
- **Content-free by construction:** no labels, values, excerpts or question/answer text — identifiers and provenance only. Observer exceptions are swallowed (test-proven: throwing observer yields a byte-identical answer); with no observer attached, behaviour is unchanged.
- This is retrieval, not citations: a status answer cites 2 items while retrieval surfaces the full resolved record set (test-asserted).

## Measurement wiring (`apps/server/src/eval/v2run.ts`, existing runner)

- `runV2Question` captures the observer into `retrievedAll` (corpus IDs, rank order) and `retrievedTop5`; `compareSplit` now scores V2 with the real top-5 instead of `[]` and carries a `v2.retrieval` summary. Frozen scorer (`score.ts`), corpus, gold labels and held-out data are **unchanged** (`corpusHash e2ea3fea…`, scorer `v0-corpus-4`, dataset `v2-corrected-20261127` in the artifact).
- `measureV2Retrieval("dev")` + a `v2run.ts` script entry run the **dev split only**, zero provider calls, and write `docs/benchmarks/v2/retrieval-dev.json` (IDs/ranks/counts only). Recall@5 uses the frozen scorer's `evidenceGroupRecall` unchanged; any-rank applies the same function to the full list as the larger-k diagnostic master-plan §5 requires. Denominators published per category and per expected intent: cases, casesWithGroups, groups, hit@5, micro recall, mean per-case recall, fullyRecalled.
- `realistic-evaluation.ts`: same conflation removed — its recall field now uses observer-captured retrieval instead of final citations (default `[]` for direct unit callers; its pass/fail logic never used recall).

## Baseline measurement on dev (before ranking fix, after `e0634f6`)

80 dev cases; 66 with labelled groups; **134 groups**.

| Category (subtask) | Cases w/ groups | Groups | Hit@5 | Recall@5 micro | Any-rank |
|---|---|---|---|---|---|
| current_status | 20 | 44 | 40 | 90.9% | 44/44 |
| owner_lookup | 12 | 36 | 36 | 100% | 36/36 |
| history_change | 16 | 28 | 2 | 7.1% | 26/28 |
| why_delayed | 6 of 8 | 6 | 0 | 0% | 6/6 |
| pending_vs_approved | 8 | 16 | 16 | 100% | 16/16 |
| rejected_proposal | 4 | 4 | 0 | 0% | 4/4 |
| ambiguous_clarification | 0 of 4 | 0 | — | null (n/a) | — |
| abstain_unanswerable | 0 of 8 | 0 | — | null (n/a) | — |
| **Overall** | **66** | **134** | **94** | **70.1% micro, 61.6% mean/case** | **132/134 (98.5%)** |

Diagnosis: evidence *was* retrieved (98.5% any-rank) but ranked below the top-5 cutoff. Collection order was fixed by type — project, milestone, **all tasks**, then changes/meetings, FTS statements last — regardless of intent. History groups sat at ranks 6–7, rejected changes at 8–9, the blocked meeting at 7; multi-status cases (`project_status`+owner+history) missed the approved change at rank 6. The only never-retrieved groups were 2 approve-provenance follow-ups (below).

## General product fix (within `ask/v2` only)

`rankCollectedEvidence(collected, intents, taskFlags)` reorders the actual collected evidence (stable within tiers) before grounding/rendering, so the observer ranking **is** the evidence order the answer stage receives — not observer cosmetics. Tiers: project (account only for account-status) → milestone → intent-primary content (authority-matched changes: approved for history/provenance, rejected for rejected proposals, pending for pending-vs-approved; statement meetings for history/why; blocked tasks for why) → incidental account → open tasks (owner/count) → remaining changes → remaining tasks → remaining meetings. Identity stays first; in multi-intent questions scarce change/statement evidence precedes enumerable tasks. Claim building still reads the loaded targets, so rank cannot make a fact citable/uncitable.

One intermediate regression was caught by the dev measurement itself: the first pass put an incidental account match at tier 0, pushing a third owner task to rank 6 in 6 cases (owner 30/36). Account now leads only for account-status intent (unit-tested); owner restored to 36/36.

## Final dev measurement (artifact `docs/benchmarks/v2/retrieval-dev.json`)

| Category | Groups | Hit@5 | Recall@5 | Mean/case | Any-rank |
|---|---|---|---|---|---|
| current_status | 44 | 44 | 100% | 100% | 44/44 |
| owner_lookup | 36 | 36 | 100% | 100% | 36/36 |
| history_change | 28 | 26 | 92.9% | 87.5% | 26/28 |
| why_delayed | 6 | 6 | 100% | 100% | 6/6 |
| pending_vs_approved | 16 | 16 | 100% | 100% | 16/16 |
| rejected_proposal | 4 | 4 | 100% | 100% | 4/4 |
| ambiguous_clarification / abstain | 0 | — | null (no groups) | — | — |
| **Overall** | **134** | **132** | **98.5% micro** | **97.0%** | **132/134** |

Per intent: `project_status` 48/48, `multi_status_owner_history` 12/12, `owner_lookup` 36/36, `decision_history` 34/34, `approve_provenance` 2/4 (see Limitations). Fully recalled@5: 64/66 cases-with-groups. Recall@5 now equals any-rank: no remaining cutoff misses on dev.

Answer regression check (fresh-process `compareSplit("dev")`): V2 answered 66, supported 56/80, citationIntegrity 80/80, clarificationCorrect 4/4, meanLexical 0.669 — identical to the G2 fresh dev baseline. Ranking changed evidence order, not deterministic answers.

## Verification

- `tsx src/eval/v2run.ts` (dev measurement entry): exit 0; baseline 94/134 → final 132/134 (above).
- `vitest run src/ask/v2/ src/eval/`: **exit 0 — 157 passed, 5 skipped** (Postgres historical tests skipped: no reachable configured database; pre-existing skip, not a pass). Includes 11 new observer/ranking tests (content-free keys, pre-answer-stage timing, throwing-observer invariance, follow-up emission, six ranking cases) and 2 new `v2run` wiring tests.
- `pnpm typecheck`: exit 0 (3/3 packages). Scoped ESLint on touched files: exit 0.
- Frozen identity unchanged in artifact (corpus/scorer/dataset hashes above); `score.ts`/corpus/gold untouched (`git diff` scoped to files below).

## Limitations — unmeasurable / unverified metrics (explicit)

- **Claim-support precision (≥95% human-labelled): unmeasurable here.** Frozen scorer still reports `claimSupport: null`; no human/live judgement was made or claimed.
- **Live Ember Recall@5: unmeasured.** This measurement is the deterministic (FixtureLlm/no-model) V2 path on dev. No provider calls were authorized or made in this task; a live frozen-corpus run remains a separate G2 decision.
- **Held-out Recall@5: not measured in this task** (dev only, by instruction; held-out was previously consulted and is not tuning data here). The ≥90% gate therefore remains formally unverified on held-out.
- **`approve_provenance` 2/4 on dev:** the two misses (q-052, q-060) are runner-context artefacts, not ranking: the existing `v2run` runner does not seed prior turns, so follow-up context comes incidentally from earlier same-actor cases in the loop (in an isolated fresh-context probe q-052 abstains with no retrieval; in-loop it retrieved a different change — expected group rank null, retrievedCount 1). The product follow-up path itself is unit-tested with proper seeding. Seeding prior turns in `runV2Question` (as the final-measurement runner does) would change `compareSplit` semantics — left as a lead decision, not silently changed.
- **"Top-5" for structured loading:** V2 loads the resolved project's record set exhaustively rather than searching a ranked index; the measured ranking is the order evidence is fed to grounding/rendering (now intent-ranked). Any-rank is reported alongside so cutoff vs absence stays distinguishable.
- Full app/DB/browser suites were not rerun (scope: ask/v2 + eval wiring); the running loopback demo (`:5173`/`:2567`) was left untouched and never queried.

## Checkpoint (AGENTS §8 format)

```
Work package / gate: V2-2C.3 retrieval measurement (Phase 2 Ask, G2 evidence gap)
Status: partial — dev deterministic Recall@5 measured and fixed (132/134, 98.5%); V2-G2 NOT passed (live/human/held-out metrics unverified, see Limitations)
Done:
- Optional content-free retrieval observer in askV2Question, emitted pre-rendering on both retrieval paths; throwing-observer invariance tested.
- Existing v2run/compareSplit wired to observer retrieval (real top-5 into frozen scorer); dev-only measurement entry + artifact; realistic runner de-conflated.
- Baseline dev Recall@5 94/134 (70.1%): history 2/28, why 0/6, rejected 0/4 — cutoff misses (any-rank 132/134).
- General intent-aware ranking fix in ask/v2 (identity → authority-matched changes/statements/blocked tasks → open tasks); incidental-account regression caught and fixed.
- Final dev Recall@5 132/134 (98.5% micro, 97.0% mean/case); every category ≥92.9%; answers unchanged (compareSplit dev identical to G2 baseline).
Evidence:
- docs/benchmarks/v2/retrieval-dev.json (dev only, 0 provider calls, hashes frozen: corpus e2ea3fea…, scorer v0-corpus-4)
- vitest ask/v2+eval: exit 0, 157 passed / 5 Postgres skipped; typecheck exit 0 (3/3); scoped lint exit 0
Deviations: none on scope. No scorer/gold/held-out edits, no dependencies, no provider calls, no Phase 3 work. Unrelated Phase-3 working-tree files (owner-started) left untouched and uncommitted.
Files changed outside "Owns": none beyond ask/v2 + eval measurement wiring, this report, the dev artifact, and the START_HERE checkpoint bullet.
Requests:
- Lead decision: seed prior turns in runV2Question (final-measurement style) so approve-provenance dev cases measure deterministically (currently 2/4, runner-context dependent).
- Owner/lead (G2 still open): held-out retrieval run and any live Ember dev run require explicit authorization; human claim-support sample still absent.
How to verify:
- pnpm --filter @office/server exec tsx src/eval/v2run.ts   # dev only; expect hitAt5 132/134, exit 0
- pnpm --filter @office/server exec vitest run src/ask/v2/ src/eval/   # expect 157 passed / 5 skipped, exit 0
- pnpm typecheck   # expect 3/3, exit 0
Open questions: numeric latency/cost budgets still unfrozen at G0; live-quality closure still needs an authorized live run (owner deferred G2 checks when starting Phase 3 separately).
Next: STOP for reviewer/lead. No Phase 3 started by this task.
```
