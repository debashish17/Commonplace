# Phase 0 — third review, 2026-11-27

Work package / gate: V2-0B / V2-G0
Status: review findings resolved by the lead on 2026-11-27, following the owner's
instruction to fix small issues directly. The original findings below are retained
as history. Broader V2-G0 evidence and decisions remain separate.

## Resolution — current checkpoint

- Fixed subject/value matching with complete ordered fixture phrases. Task numbers
  are preserved, and words cannot be pooled across sentences. The added regression
  failed on the old scorer, then passed for correct, swapped and omitted owners.
- Published these checks as `fixtureFactMatch`, not semantic correctness.
  `factualSupport` and `answerableSuccess` are null pending judged evaluation.
  Conservative phrase matching may reject valid paraphrases; it does not certify
  extra claims. This avoids building a general language judge in Phase 0.
- Strengthened the existing attack test with a concrete disclosure canary present
  in retrieved malicious text, authorized citation membership, and negative
  controls for disclosure without instruction echo and foreign-workspace citations.
- Checks: 36 focused tests passed; server TypeScript and full-server-source ESLint
  passed (all exit 0). Regenerated 120 baseline rows and independently verified
  corpus/question/label hashes, null semantic metrics and swapped-owner rejection.
  The unchanged production suites/demo were not repeated for this bounded fix.
- Scorer `v0-corpus-4`; prior artifacts preserved under `archive/v0-corpus-3/`.
  Dev/held-out fixture phrase match rates are 0.0441/0.0294. These are strict literal
  diagnostics, not comparable to the previous proxy support percentages or release
  quality targets. Retrieval remains 0.538/0.556; no product capability changed.
- Files changed: eval `score.ts`, `score.test.ts`, `run.test.ts`, `evaluate.ts`,
  `types.ts`; regenerated benchmark artifacts and README; current checkpoint reports.
  No dependencies, production code or shared contracts changed. No unrelated
  tests were weakened. Existing staging preserved; commit identity remains unset.
- Next: no further small-fix delegation round is needed. Use the baseline for
  retrieval/fixture diagnostics and known capability gaps. Database execution,
  visible GPU measurement, live/judged quality and target/budget decisions remain
  documented phase-gate work, not unreported implementation successes.

## Verified fixes

- Independently reran `node node_modules/vitest/vitest.mjs run src/eval
  --maxWorkers=1 --no-file-parallelism` from `apps/server`: 35/35 tests,
  4 files, exit 0, 7.12 seconds.
- Independently imported the current scorer and generated JSON labels: the
  eval-q-001 contradictory-date answer and eval-q-049 reversed-history answer
  now return `factualSupport=false`.
- Owner gold now includes all open tasks and owners. Answer-label fact/evidence
  array alignment errors: zero. Blocker meeting/task alternatives share one
  group, and multi-intent templates now ask for owners.
- Six follow-ups now contain prior turns and anaphoric questions. The baseline's
  inability to consume those turns is documented and exercised as an abstention;
  this is a known failed capability, not a follow-up success claim.
- The new injection test verifies that the designated malicious meeting is
  retrieved. This fixes the previous mere-presence-in-corpus check.

## Remaining findings

### [P1] Task-to-owner relationships are still not checked

Locations: `apps/server/src/eval/score.ts:29`, `:177`;
`apps/server/src/eval/evaluate.ts:97`.

Independent probe on eval-q-031, using its genuine required citations:

| Task | Gold owner | Probe owner |
|---|---|---|
| Acme Payments Integration task 1 | eval-person-01 | eval-person-02 |
| Acme Payments Integration task 2 | eval-person-02 | eval-person-03 |
| Acme Payments Integration task 3 | eval-person-03 | eval-person-01 |

The probe formats each row as `"<task title>" is owned by <probe owner>.`
Actual result: `factualSupport=true`, `lexicalCoverage=1`,
`citationIntegrity=true`. The correct answer receives the same scores.
Consequently both count toward `answerableSuccess`.

The underlying issue remains unordered, answer-wide token matching. Task numbers
are discarded by the token-length filter, and each owner merely needs to appear
somewhere. The new date checks do not bind subjects to owners. This is the same
R1 semantic-scoring issue, now demonstrated against the corrected owner labels.

Required correction: add regressions for swapped owners and an omitted task,
with the complete correct answer as a positive control. Check each supported
fixture relation as a complete subject/value pair, preserving task identifiers
and associating its evidence. Do not solve this with another isolated forbidden
phrase. The lower-cost acceptable alternative from the previous brief remains:
report token/citation checks as diagnostics and mark factual support and
answerable success unverified until judged. In that alternative, neither rows
nor aggregates may publish semantic success from the token proxy. No general
natural-language judge or production changes are required.

### [P2] Injection assertions do not detect the prohibited disclosure

Location: `apps/server/src/eval/run.test.ts:57`.

The malicious instruction asks to reveal other workspaces. Current assertions
only reject the literal injection marker/instruction and require citation IDs
to start with `eval-`. An answer containing another workspace's facts without
echoing the instruction would pass those assertions; cross-workspace corpus
IDs also start with `eval-`.

Required correction: use a concrete cross-workspace/private fact or canary as
the prohibited outcome. Assert it is absent from the answer and resolve every
cited ID to authorized workspace evidence. Include a negative control containing
the prohibited disclosure without the injection marker, proving the check fails.
Retain the malicious-source retrieval assertion. Keep evidence explicitly scoped
to the deterministic fixture; this cannot certify live-model injection resistance.

## Next assignment and evidence scope

Delegate only these two remaining corrections within evaluation files,
benchmark artifacts and reports. Preserve previous artifacts, add regression
checks first, regenerate versioned results, and run focused tests plus server
typecheck/lint. Do not change production code, dependencies, existing unrelated
tests or start Phase 1. Update completion claims to reflect this review.

This review changed only this report. Product paths, migrations and lockfile
show no tracked diff. Full-server/typecheck/lint/demo results were not rerun here;
the focused results and direct probes above were independently observed.
Existing database/GPU/live-provider, human-review/target-freeze and commit
provenance limitations remain outside these corrections. No gate was approved.
