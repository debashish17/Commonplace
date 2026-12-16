# 0B correction — Phase 0 review fixes R1–R4 (return for review)

Work package / gate: V2-0B (Phase 0; **stop at V2-G0 — Phase 1 not started**)
Status: reviewed and remaining small fixes completed by the lead. Current evidence:
`PHASE_0-review-3.md`, Resolution (scorer v0-corpus-4, 36 focused tests, typecheck
and lint passed). Earlier descriptions and percentages below are historical.
Prerequisite commit: `d6ed27f209876b8f003cf6d3c7b2786402530518` (tag `v2-baseline-d6ed27f`)
Branch: `codex/v2-0a-baseline`; date: 2026-11-27
Responds to: `docs/reports/v2/PHASE_0-review.md` (R1–R4, in order R2→R3→R4→R1)

## Summary

All four blocking findings are corrected within Phase 0 ownership
(`apps/server/src/eval/**`, `docs/benchmarks/v2/**`, package/task reports).
No production code, shared contract, migration, lockfile or demo changed.
Regression tests were written first and shown red (7 failed / 14 passed,
`eval-regression-red.log`), then fixed to green (27/27, `eval-regression-green.log`).
Old artifacts preserved at `docs/benchmarks/v2/archive/v0-corpus-1/`
(hash `b2c99b36…`, baseline 0.588/0.294) — **superseded, do not use**.

## Fixes

- **R2 corpus integrity:** task owners now ws-local (wsPerson); meetings
  round-robin so every project has linked evidence; every project has an
  approved change (22 changes; pending on 01/05/07/09/03/11, rejected on
  03/06/10/12) with ws-local proposer/approver and same-ws meeting; no
  borrowing — pending/rejected questions cycle only their owner pools;
  ambiguous actors fixed to ws01 (dev) / ws03 (held-out). Tests validate
  every owner/proposer/approver/meeting/actor FK and every gold ref.
- **R3 split independence:** dev families = ws01/02 projects (01–08),
  held-out = ws03 projects (09–12); ambiguous Acme (dev) vs Initech
  (held-out); 4 templates/actor cursor give 120 unique
  (text, workspace, actor) contexts (verified). Metrics split by
  split×category; `manifest` now version-hashes questions/labels
  (`v0-corpus-2`, `v1-corrected-20261127`, corpus `e2ea3fea…`).
- **R4 meaningful gold:** 3 evidenced blockers (`BLOCKED_REASONS` surfaced
  via `EvalRepo.mapTask`) with `Blocked because …` transcripts;
  unsupported-why returns abstain; multi-intent (3 facts, incl. history)
  and follow-up approval-provenance (`approve_provenance`) cases;
  abstain subtypes cover CEO/revenue, cross-workspace denial,
  private-note denial, and injection links (meetings 018/043).
- **R1 scoring:** new `score.ts` — `lexicalCoverage` diagnostic (tokens)
  is no longer called support; strict `factualSupport` requires literal
  date/ID presence, non-negation per sentence, per-fact `factEvidence`,
  and no `forbiddenClaims` hit; `claimSupport: null` (human judgment
  pending). Tests add negation, forbidden-fabrication, wrong-date,
  wrong-evidence, extra-sentence (human queue), and partial multi-intent
  cases; the known-good fake now cites the milestone.

## Evidence — corrected baseline (deterministic, FixtureLlm)

`baseline.json` (log `baseline-0B3-corrected.log`, 731ms; commit d6ed27f;
scorer `v0-corpus-2`): dev recall 0.598, factualSupport 0.279;
held-out recall 0.616, factualSupport 0.265; integrity 1.00 both;
abstention 1.00; clarification 0.00; p50 4ms / p95 15ms. Only
`current_status` (~0.80) and evidenced `why_delayed` score; owner/
pending/history/rejected score 0 (fixture phrasing / unretrievable
changes — documented gaps, not scorer leniency). Full server suite
`server-post-correction.log`: 46 files, 275 passed + 39 skipped, exit 0.
`tsc --noEmit` 0; `eslint src --max-warnings 0` 0.

## Deviations / Files changed

- Files: `apps/server/src/eval/{types,corpus,corpus.test,repo,score,score.test,evaluate}.ts`
  (edited), `docs/benchmarks/v2/archive/v0-corpus-1/*` (preserved copies),
  regenerated `corpus/questions/labels/corpus-manifest/baseline.json` +
  `baseline-0B3-corrected.log`, `eval-regression-{red,green}.log`,
  `server-post-correction.log`, `README.md` eval-hash line,
  `environment.json` (inventory refresh), reports `v2/0B-correction.md`,
  `v2/0B.1.md`, `v2/0B.2.md`, `v2/0B.3.md`, `V2-0B.md`.
  No production/test-config/dependency change.
- Disclosed seaming: eval `Task` keeps `projectId` only in the
  shared shape; `tasks({accountId})` still filters on corpus IDs.

## Requests (re-review / G0)

1. Re-review R1–R4 against `eval-regression-{red,green}.log` + new artifacts.
2. Human gold-label + judged-claim sample (incl. calibration of the
   deterministic proxy); freeze thresholds/budgets.
3. Provider/spend auth for live baseline; Docker for DB acceptance;
   visible-browser GPU sample; Git identity + pnpm reconciliation.

How to verify: `pnpm --filter @office/server exec vitest run src/eval/`;
`... exec tsx src/eval/generate.ts`; `... tsx src/eval/evaluate.ts`
(keys unset). **Do not tune on held-out; corrected run is
development-only evidence.**

## Second correction — 2026-11-27 (re-review R1 + R4 remains)

Responds to `PHASE_0-rereview.md`. Prior artifacts preserved at
`docs/benchmarks/v2/archive/v0-corpus-2/` (corpus `e2ea3fea…`,
scorer `v0-corpus-2`, support 0.279/0.265) — **superseded, do not use**.

- **R1 (P1):** new regression tests show the rereview probes failing on
  the old scorer (eval-q-001 wrong-date + negated-correct, eval-q-049
  reversed history; `eval-rereview-red.log`: 7 failed / 28 passed), then
  fixed: `factContradicted` adds per-sentence negated-literal, wrong-date
  (date present without correct date) and reversed-literal checks;
  `answerableSuccess` now equals `factualSupport` (no lexical combo).
- **R4 owner gold:** every owner-lookup label now holds one
  `` `"title" is owned by owner` `` fact per open task (3 facts) with
  parallel `factEvidence`; multi-intent includes all 3. Third multi
  template now asks status+owner+history.
- **R4 alignment:** `why_delayed` evidenced `factEvidence` merged to
  `[[meeting, task]]` (one fact, one group); alignment regression
  asserts `factEvidence.length === expectedFacts.length` for all
  answer labels.
- **R4 follow-up/attack:** `EvalQuestion.priorTurns` added; follow-ups
  are now anaphoric (`Who approved that change?` + prior
  `What changed for …?`) and the single-turn runner is marked
  unsupported for them (runner test asserts abstention). Injection
  test now proves `eval-meeting-018` is in full retrieval for a
  held-out Initech question and the answer discloses nothing injected.
- Evidence: focused 35/35 (`eval-rereview-green.log`); server suite
  `server-post-rereview.log` 46 files 283 passed + 39 skipped; `tsc` 0;
  `eslint src` 0. New baseline (`baseline-0B3-corrected2.log`, 661ms):
  dev recall 0.538, factualSupport 0.456; held-out recall 0.556,
  factualSupport 0.441; integrity 1.00, abstention 1.00,
  clarification 0.00; owner 1.00 both splits; history/pending/
  rejected 0 (unretrievable gaps). New hashes: questions `2fad1a5d…`,
  labels `ce801a52…`, scorer `v0-corpus-3`.
  Prior values above are historical and must not be cited as current.
