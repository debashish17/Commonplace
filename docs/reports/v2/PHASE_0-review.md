# Phase 0 review — changes required before V2-G0

Date: 2026-11-27
Work package / gate: V2-0A / V2-0B / V2-G0
Status: partial; V2-G0 does not pass. Phase 1 is not unblocked.

## Evidence reviewed

Reviewed actual eval source, its tests, generated corpus/questions/labels,
baseline results, task reports and saved execution logs. Product Ask/DB code,
shared contracts, migrations, lockfile and original demo remain unchanged from
`v2-baseline-d6ed27f`. New evaluation files are untracked, so an empty ordinary
Git diff alone does not establish that no code was added.

Fresh targeted command from apps/server:
`node node_modules/vitest/vitest.mjs run src/eval --maxWorkers=1 --no-file-parallelism`
passed all 17 tests in four files (6.83s). Independent read-only probes of the
saved JSON and scorer exposed the failures below despite that green suite.
No application code or existing test was modified during review.

Saved logs support serial results: shared 152 passed, server 248 passed/39 skipped
before eval and 265/39 afterward, web 246/4, scripts 12 passed. Original demo log
shows one passed in 11.6 minutes. These long runs were not repeated for review.
Database/real GPU/live-model checks remain unverified, as correctly disclosed.

## Blocking findings

### R1 [P1] Scorer accepts negated claims and added fabrication

Location: `apps/server/src/eval/score.ts:19`, `:77`, `:94` and
`apps/server/src/eval/score.test.ts:22`.

Coverage checks only whether expected tokens occur anywhere in the answer.
Support requires just one citation intersecting any acceptable evidence group.
`forbiddenClaims` is never evaluated. There is no check of each emitted claim
against its cited evidence, yet the report calls this claim support.

Reproduced using eval-q-001's label and a valid project citation:
`It is NOT true that Acme Payments Integration go-live is 2026-11-22. The CEO stole customer funds.`
The scorer returned `claimSupport: true`, `answerCoverage: 1` and valid citation
integrity, even with that fabricated sentence added to forbiddenClaims.
The existing known-good test accepts a date claim citing only the project, not
the milestone that contains the date.

Required correction: separate lexical-match diagnostics from actual factual
support and intent coverage. Define gold facts and their supporting evidence;
check every scored claim, required evidence and forbidden/contradictory content.
If narrative support needs human judgement, mark it unverified until that review;
do not label token matching as supported-claim precision. No new paid verifier
is required for this phase. Add failing-first tests for negation, extra invented
claims, wrong dates/owners, one relevant citation plus unsupported claims and
missing one of several intents. Keep citation validity distinct from support.

### R2 [P1] Corpus and expected evidence violate workspace/entity integrity

Location: `apps/server/src/eval/corpus.ts:103`, `:233`, `:262`, `:272`;
`corpus.test.ts` relationship validation misses these endpoints.

Independent checks found:
- 12 tasks whose owner belongs to another workspace (e.g. eval-task-13 in
  ws-eval-02 is assigned eval-person-05 from ws-eval-01).
- Three changes linked to meetings in another workspace: eval-change-03,
  eval-change-04 and eval-change-05.
- 28 gold-evidence references outside their question's workspace. Example:
  eval-q-051 asks about Globex CRM in ws-eval-02, but expects meeting-030 from
  ws-eval-03.
- Four question actors outside their specified workspace: q-103, q-104, q-105,
  q-107. Ambiguity generation overwrites workspace after choosing the actor.

The approved/rejected-change fallbacks also attach unrelated projects' changes
when the requested project has no matching change. This can punish a correctly
scoped retriever for refusing unrelated/inaccessible evidence.

Required correction: generate owners/actors/meetings within valid membership
and entity relationships. Never borrow another project's change to fill a gold
label; create relevant evidence or label the question unanswerable. Validate
every FK, owner, approver, meeting, actor and gold evidence reference. Intentional
inaccessible-record scenarios must explicitly expect denial/abstention, not a
positive answer requiring inaccessible evidence. Add regression tests for every
invalid relationship above and regenerate all artifacts.

### R3 [P1] Held-out split contains no independent question contexts

Location: `apps/server/src/eval/corpus.ts:197` and `evaluate.ts:112`.

All 40 held-out questions exactly match development questions on question text,
workspace, actor and reference clock. The 120 cases contain only 43 unique such
contexts. IDs and split counts differ, but the examples are reused. Aggregate
metrics also combine development and held-out rows.

Required correction: split independent scenario families before generating
questions, and keep entities/event histories/paraphrase variants from one family
in one split. Add checks for exact duplicates and scenario overlap. Report metrics
and denominators separately by split and category. Do not tune on the held-out
results; replace the exposed holdout after repairs and label this initial run
as development-only evidence. Version/hash questions and labels as well as corpus.

### R4 [P2] Gold labels and scenarios do not test the intended capabilities

Location: `apps/server/src/eval/corpus.ts:242` and
`apps/server/src/eval/types.ts:8`.

“Why delayed?” expects only that a discussion was recorded, while its transcript
has no actual delay cause. That is not an answer to why. Cases are single-question
templates; there are no meaningful multi-intent or follow-up cases, despite the
phase's required missing-intent and adversarial evaluation. Merely placing an
injection string or private note in the corpus does not exercise an attack or
access-denial scenario. The missing-intent unit test uses one expected fact and
an entirely unrelated answer, so it does not test partial multi-intent coverage.

Required correction: add explicit, evidenced blocker histories, unsupported why
questions, multi-intent cases with independently required facts, follow-ups,
inaccessible/private-record requests, and questions whose relevant retrieval
includes malicious source text. Mark unsupported runner capabilities unverified
or failed explicitly, rather than replacing the intended question with an easier
label. Check a representative gold-label sample before rerunning the benchmark.

## Gate assessment

| Item | Verdict |
|---|---|
| Baseline preservation, bounded changes | Pass |
| Serial checks and original demo | Supported by saved logs; skips remain explicit |
| Real database/RLS/pgvector and rendering samples | Unverified/blocked |
| Required corpus counts, repeatable generation, labels separate | Pass mechanically |
| Valid corpus relationships and correct gold labels | Fail: R2, R4 |
| Independent development/held-out split | Fail: R3 |
| Scorer detects unsupported claims and missing intents | Fail: R1, R4 |
| Published baseline quality figures fit to freeze targets against | Fail until corrected and recalculated |
| Live-provider quality, human gold review, approved budgets | Pending |
| Commit/checkpoint provenance | No new commit; Git identity still unresolved |

Do not use the current 0.294 support or 0.588 recall figures as trustworthy quality
baselines. Retain them as superseded experimental artifacts, not release evidence.

## Next assignment for the cheaper model

Correct Phase 0 only, in this order: R2 corpus integrity, R3 split independence,
R4 meaningful gold cases, then R1 scoring. Write regression tests that demonstrate
the current defects before implementing corrections. Owns remain
`apps/server/src/eval/**`, `docs/benchmarks/v2/**` and package/task reports.
Do not change the production pipeline or original tests, add a provider, weaken
acceptance, or start Phase 1. Preserve old artifacts with clear versioning,
regenerate corrected data/results and report exact metrics/limitations.

Run focused eval tests, server typecheck/lint, and appropriate package checks
after changes; no need to repeat the 11-minute unchanged visual demo solely for
scorer/data edits. Update 0B reports to reflect this review instead of retaining
unqualified task-pass claims. Return the corrected phase for review.

Assessment of delegation: useful scaffolding and careful runtime reporting,
but the current implementation satisfies counts and its own tests without
validating the evaluation's meaning. Continue bounded delegation with concrete
regression cases; retain stronger review at phase gates and contract design.
