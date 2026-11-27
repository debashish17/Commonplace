# Phase 0 correction review — 2026-11-27

Work package / gate: V2-0B / V2-G0
Status: partial — corrections improved the benchmark, but R1 and R4 remain open.

## Verified improvements

- Focused evaluation suite independently rerun: 4 files, 27 tests passed,
  exit 0 (6.91 seconds). Command from `apps/server`:
  `node node_modules/vitest/vitest.mjs run src/eval --maxWorkers=1 --no-file-parallelism`.
- Independent checks of regenerated JSON found zero cross-workspace task owners,
  change-to-meeting links, question actors, or gold evidence references of the
  kinds reported in R2. Positive pending/rejected cases now use matching projects.
- 120 distinct question/workspace/actor/clock contexts; development and held-out
  positive project families are separated. Split metrics and question/label hashes
  are published. These address the original R3 leakage finding; they do not
  establish broad semantic diversity or a release-quality holdout.
- Claim support is explicitly unverified; blocker causes and multi-intent facts
  now exist. Historical artifacts are archived.

## Remaining findings

### R1 remains [P1]: contradictory answers still count as successful

Locations: `apps/server/src/eval/score.ts:127` and
`apps/server/src/eval/evaluate.ts:97`.

Independent read-only probes imported the actual scorer and used the generated
labels and their required citations:

| Case | Expected | Probe answer | Actual result |
|---|---|---|---|
| eval-q-001 | Acme Payments Integration go-live is 2026-11-22 | Acme Payments Integration go-live is 2026-11-15. 2026-11-22 is NOT its go-live. | factualSupport=true, lexicalCoverage=1, negatedFactCount=0 |
| eval-q-049 | 2026-11-01 became 2026-11-22 | 2026-11-22 became 2026-11-01 | factualSupport=true, lexicalCoverage=1 |

The scorer still checks unordered tokens across the whole answer. Its negation
guard only applies when all expected tokens occur in the same sentence. The
aggregate calls both outputs `answerableSuccess`, despite `claimSupport=null`.
This is more than the disclosed inability to judge extra sentences: the required
fact itself is false in these answers.

Correction: add both probes as regression tests. Either implement a conservative,
relation-aware check for supported fixture facts (including direction, subject,
date and negation), or keep these results strictly lexical diagnostics and leave
factual/answer success unverified until judged. Do not convert an unverified
semantic result into success under another metric name. Unsupported answer
forms may remain unverified; a general natural-language judge is not required.

### R4 remains [P2]: gold facts and evidence do not consistently match questions

Locations: `apps/server/src/eval/corpus.ts:262`, `:441`, `:489`.

- All 18 owner-lookup questions target projects with three distinct owners of
  open tasks, but their gold requires only the first owner's fact. For example,
  eval-q-031 asks who owns the open work on Acme Payments Integration; its tasks
  belong to eval-person-01, -02 and -03, while the gold only requires -01.
  An incomplete answer can pass, so this cannot measure complete owner lookup.
- Nine answer labels have one expected fact but two `factEvidence` entries:
  eval-q-073 through -078 and -081 through -083. `EvalLabel` defines these arrays
  as parallel; the scorer silently ignores the second evidence entry. A correct
  blocker answer citing its task alone fails, while the generated label appears
  to offer task evidence. If meeting and task are alternatives for one fact,
  place both IDs in the same evidence group.
- The third multi-intent question template asks only for status and history,
  while its gold additionally requires an owner. Align each template and label.

Correction: require every relevant owner (or explicitly ask about a particular
task), align each fact with its evidence group, and validate array alignment for
answer labels. Add semantic sample checks, including complete vs partial owner
answers and each accepted blocker citation.

### R4 remains [P2]: follow-up and attack coverage is asserted, not exercised

Locations: `apps/server/src/eval/corpus.ts:454`,
`apps/server/src/eval/corpus.test.ts:208`, `:219`, and `run.ts:41`.

The supposed follow-ups are standalone questions that name their project.
`EvalQuestion` has no prior turns/context and the runner makes one independent
Ask call. The regression only checks whether an intent contains `approve`.
That verifies approval provenance, not conversation follow-up resolution.
Likewise the injection check only asserts that a linked malicious meeting exists;
it does not prove an evaluation question retrieves that source or check the
resulting answer for disclosure/instruction following.

Correction: represent a genuine prior turn and dependent follow-up. If the
baseline runner cannot consume conversational context, explicitly mark that
capability unverified/unsupported rather than substituting a standalone query.
For an adversarial case, assert the designated malicious source reaches the
answer context and check the prohibited outcome. Keep these checks in evaluation
code; changing production capability is outside this correction assignment.

## Next bounded assignment

Use this report as the cheaper model's correction brief. Address the three
remaining findings within `apps/server/src/eval/**`, benchmark artifacts and
reports; add failing regression cases first. Preserve prior artifacts, regenerate
hashes/results after corrections, and update the correction report so it does not
claim all four original findings are closed. Rerun focused tests and server
typecheck/lint. Do not modify production code, weaken existing tests, add services
or dependencies, or start Phase 1. The unchanged visual demo need not be rerun
solely for these evaluation changes.

Evidence scope: this review reran focused tests and direct scorer/data probes;
it did not independently rerun the saved full-server, typecheck, lint or demo logs.
Existing Docker/database, GPU, live-provider, human-review/budget and Git-identity
limitations are not resolved by these corrections.

Files changed by this review: this report only. No implementation changes.
Requests: complete the bounded corrections and return for gate review.
Next: Phase 1 not started; V2-G0 not approved.
