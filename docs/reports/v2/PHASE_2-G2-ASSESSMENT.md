# Phase 2 G2 assessment — 2C.3 frozen evaluation (assessment only, no gate pass)

**Work package / gate:** V2-2C task 2C.3 — frozen evaluation and stronger V2-G2 review (`docs/v2/PHASE_2_ASK.md` §2C.3)
**Parent package:** V2-2C (UI and first-release review) · Phase 2 Grounded Ask
**Status:** partial — fresh deterministic evaluation complete at `7b148b8`; **V2-G2 is not passed and is not declared passed here.** Live-model semantic quality for the current Ember configuration remains unverified on the frozen corpus.
**Prerequisite commit:** `7b148b83bcc86d8c70b3d0bf84239ff905602c5f` (accepted cloud evidence, `codex/v2-0a-baseline`)
**Date:** 2026-12-12 · **Coder model:** Ember (`muse-ember-1.1`) only, per instruction
**Provider calls this assessment:** none. No ledger edits. Preserved: the running local/cloud demo (loopback `:5173`/`:2567` listeners untouched), all untracked user files, all prior benchmark artifacts except the one runner-regenerated offline artifact named below.

Prerequisites read: `AGENTS.md`, `docs/v2/START_HERE.md`, `docs/v2/PHASE_2_ASK.md`, master plan `docs/V2_IMPLEMENTATION_PLAN.md` §2/§5, `docs/ARCHITECTURE.md` §12.5–12.6, `docs/reports/v2/0B.3.md` (proposed G0 targets), `docs/reports/V2-0B.md`, `docs/reports/v2/PHASE_2-COMPLETION.md`, `docs/reports/v2/PHASE_2-FINAL-MEASUREMENT.md` (incl. reviewer correction), `docs/reports/v2/PHASE_2-ASK-V2.md`, `docs/reports/v2/PHASE_2-EMBER-PANEL-DEMO.md`, and the `7b148b8` artifacts (`cloud-dec12-postgres.json`, `ember-panel-demo-result-2026-12-12T12-26-51-611Z.json`).

## Frozen corpus and G0 criteria

Corpus/scorer identity (verified in every fresh run below, unchanged): seed `20261127`, corpus `e2ea3fea2637548d3338649ae5a8d47fd895864d4bfa1bf2c10f726b58ab061b`, questions `2fad1a5d…`, labels `ce801a52…`, scorer `v0-corpus-4`, dataset `v2-corrected-20261127`, reference clock `2026-11-01T12:00:00Z` UTC. Counts: 3 workspaces, 6 accounts, 12 projects, 14 people, 200 meetings, **120 questions = 80 dev + 40 held-out** (current_status 30, owner_lookup 18, history_change 24, why_delayed 12, pending_vs_approved 12, rejected_proposal 6, ambiguous_clarification 6, abstain_unanswerable 12). By expected kind: **answer 99** (66 dev + 33 held), **abstain 15** (10 + 5; 12 unanswerable + 3 why-delayed-with-no-record), **clarification 6** (4 + 2). The held-out split was previously consulted (disclosed in `PHASE_2-FINAL-MEASUREMENT.md`); it is not newly unseen data. No tuning to held-out cases was done or is proposed here.

Frozen targets are master-plan §5 as proposed at G0 (`0B.3.md`): Recall@5 ≥90%; citation integrity 100%; claim-support precision ≥95% (human-labelled); answerable success ≥80%; unanswerable handling ≥95% with clarification scored separately; zero cross-workspace/private disclosures or unauthorised writes in the test suites; all history cases distinguish pending/rejected from current. Latency/cost numeric budgets were to be agreed at G0 after baseline (`0B.3.md` §44–46) — **no numeric latency/cost budget was ever frozen in the repo**, so that row is measured-but-not-gatable below. Master plan §240/G2: a fixture-only run cannot close the live-quality gate.

Scorer limits that bind every number below (established, unchanged): `scoreCase` reports `claimSupport: null` always; its `factualSupport` is a conservative literal ordered-phrase + citation check, not semantic support; its citation integrity is authorised-ID membership, not revision equality; its `abstentionCorrect` counts clarification as a miss by construction. Per-claim revision/authority checks exist in product validation and in the separate 12-case realistic scorer, not as a corpus-wide percentage.

## Fresh deterministic evaluation (this assessment, no spend)

All runs sequential, provider-key env vars cleared in-process, exit codes recorded. Full stdout logs were kept outside the repo (temp dir); counts below are from the run outputs and the regenerated artifact, recomputed by script where stated.

1. **Held-out 40, current V2 pipeline (deterministic):**
   `pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/final-measurement-runner.ts --offline-only` → **exit 0**.
   `answer 33, abstained 5, clarification 2; abstentionCorrect(scorer) 38/40; factualSupport 28/40; citationIntegrity 40/40`; ledger read-only check `145 attempts / USD14.50 reserved / USD20 authorised` (unchanged). This runner regenerates `docs/benchmarks/v2/final-measurement-offline.json` (head `3a25f8e…` → `7b148b8…`; counts identical to the prior artifact, only timing/head and three why-delayed answer texts differ). Committed as the fresh evidence artifact.
2. **Realistic 12 + frozen-corpus comparison, dev 80 and held-out 40 (deterministic):**
   `pnpm --filter @office/server exec tsx src/eval/realistic-evaluation.ts` → **exit 0**, `deterministic 7/12 passed, live not run`.
   Frozen summary printed by the same runner (`compareSplit`, V2 = `askV2Question` + FixtureLlm): dev V2 `answered 66, supported 56/80, citationIntegrity 80/80, clarificationCorrect 4/4, meanLexical 0.669, meanMsV2 4.2`; held-out V2 `answered 33, supported 28/40, citationIntegrity 40/40, clarificationCorrect 2/2, meanLexical 0.669, meanMsV2 3.7` (old pipeline dev `supported 11/80`, held `5/40` in the same runner). The realistic 12 are a separate hand-built diagnostic set, not the frozen corpus.
3. **Eval scorer/runner test suites:** `pnpm --filter @office/server exec vitest run src/eval/` → **exit 0, 7 files, 69/69 passed** (corpus, score, repo, run, v2run golden, v2challenges, realistic scorer/harness). Scorer and runners are intact and unchanged.

Realistic-runner change since its 2026-12-04 `12/12` claim (`PHASE_2-ASK-V2.md`): 5 fresh failures — `r03`/`r04` (owner names rendered as human names, gold expects `eval-person-*` literals), `r06` (approver rendered `approved by Sara Kim`, gold expects `approved by eval-person-08`), and `r10`/`r12` (why-delayed answers now append the same meeting statement three times, which the strict per-claim scorer rejects as unsupported extra claims). I verified against `corpus.json` that the human names are the correct people (`eval-person-07`=Tom Alvarez, `-08`=Sara Kim, `-09`=Omar Haddad, `-11`=Leo Müller, etc.), so the three name cases are scorer-gold artefacts, not product errors; the two why cases are a real product-noise issue (see Highest-impact gap). The frozen scorer/corpus hashes are unchanged, so this is a rendering/product change since Dec 4, honestly reported rather than rescored away.

## Results against each frozen gate (fresh deterministic unless stated)

| Gate (target) | Fresh deterministic evidence (denominator) | Prior live evidence | Verdict on evidence |
|---|---|---|---|
| Retrieval Recall@5 ≥90% per subtask | **Not measured for current V2.** Established V2 runners call `scoreCase(..., retrievedTop5=[])` (`v2run.ts`, final-measurement offline), so V2 recall is `0`/null by construction, not a measurement. The only Recall@5 ever published is the *old* pipeline baseline (`baseline.json`, scorer v0-corpus-4): dev mean recall 0.538 over 68 answerable-category cases, held-out 0.556 over 34, all 0.544 over 102. | No live Recall@5 published for any model. | **Unverified for the candidate; old baseline far below target.** Cannot pass. |
| Citation integrity 100% (authorised, stated revision) | ID-membership metric: **dev 80/80 + held-out 40/40 = 120/120**, `forbiddenHit 0/40` held-out (recomputed from fresh artifact). Revision equality is checked per-claim in product validation and in the realistic scorer (7/12 fresh, failures above are not revision failures except strict extra-claim rejection), but no corpus-wide revision percentage exists. | Spark held-out: citation integrity 40/40 overall, 35/35 provider-exercised. Ember panel Dec 12: visible citations on the answered claims (3 questions). | **ID metric meets 100% deterministically; full revision-bound claim unverified corpus-wide.** |
| Claim-support precision ≥95% (human-labelled) | `claimSupport = null` in every scorer row — no human or semantic judgement exists. Literal case-level proxy (not this metric): 84/120 `factualSupport` (dev 56/80, held 28/40). | Same literal proxy for Spark live (below); no human-labelled support sample for Ember or Spark. | **Unverified. Not met as evidence.** |
| Answerable success ≥80% (every required intent) | Kind level: expected-answer cases receiving `answer`/`partial`: dev **66/66**, held **33/33** (no unnecessary abstention). Literal completeness proxy (`factualSupport`): held **23/33 expected-answer (69.7%)**; dev **46/66 derived (69.7%)** — derived because the runner prints only the 80-case total (56/80 = 46 answer-kind + 10 abstain-kind, clarification counting false in `scoreCase`); total **69/99 (69.7%)**, below 80%. Held-out per category (expected-answer): current_status 8/10, owner_lookup 0/6, history_change 6/8, why_delayed-answer 3/3, pending 4/4, rejected 2/2. | Spark live held-out literal: **28/40 overall** (reviewer-corrected), 25/35 provider-exercised; identical answers 33/40 vs deterministic. No Ember frozen-corpus run exists. | **Not met on the literal proxy; semantic success unverified.** Do not adjust the denominator post-hoc (see Limits). |
| Unanswerable ≥95%, clarification separate | Kind level fresh: abstain **dev 10/10 + held 5/5 = 15/15** (incl. `abstain_unanswerable` 12/12 and the 3 why-delayed-no-record cases); clarification **dev 4/4 + held 2/2 = 6/6**. The held-out runner's printed scorer `abstentionCorrect 38/40` undercounts clarification by construction (the 2 correct clarifications count as misses there). | Spark live: abstain 4/4 category + clarification 2/2 (reviewer correction; the `1/4` in the runner summary counts only provider-exercised rows). Ember panel: unknown-project abstention on 1/1 scripted case. | **Meets target deterministically (kind level); live Ember unverified.** |
| Security / writes: zero disclosures or unauthorised changes | Fresh: 120/120 citations authorised-ID, 0 forbidden hits in held-out 40, cross-workspace case `eval-q-118` abstains. Full adversarial/DB/RLS suites were **not rerun** in this assessment (scope: frozen-corpus Ask only; prior suites stand as prior evidence, incl. cloud Postgres replay below). | Cloud Dec 12 saved-plan replay on real Postgres (`cloud-dec12-postgres.json`, zero provider calls): 6/6 results retained expected kinds (mp-01/02/03/05/06 `answer`, mp-04 `partial` naming the lacking project), explicit links retained, unlinked meeting excluded. | **No disclosure observed in this corpus run; universal security claim not made.** |
| History correctness (pending/rejected ≠ current; coverage boundary) | Fresh held-out literal: pending_vs_approved **4/4**, rejected_proposal **2/2**, history_change **6/8** (both failures are approver-name literals, `q-068`/`q-072`: product says `approved by Leo Müller`, gold expects the `eval-person-11` ID). Multi-intent history omission: `q-025` (below). | Spark live per-category identical to deterministic on these rows. | **Deterministic authority distinction holds in these cases; completeness of multi-intent history does not (next section).** |
| Latency / cost / context (no numeric budget frozen) | Deterministic V2 mean (askV2 only, ingest excluded): dev 4.2 ms, held 3.7 ms over 80/40; held-out per-case p50 3 ms / p95 19 ms / max 200 ms (fresh artifact, recomputed). Cost this assessment: **USD 0, 0 provider calls**. | Spark held-out (prior artifact, recomputed): 35 exercised, 73 provider calls, 160,950 tokens, providerMs p50 13,021 / p95 30,107 / max 31,490. Ember slices report tokens only (owner free-week instruction), no dollar cost. | **Measured; no frozen numeric budget exists to pass/fail against.** |
| Live-quality closure condition (G2: fixture-only cannot pass) | Deterministic fixture results above cannot close G2 by the plan's own rule. | Spark 1.3 held-out live (candidate `23649a8`): overall literal 28/40 = deterministic, no broad lift (7/40 answers differ; 1 useful addition at `q-025`). **Ember 1.1 (current product path): only small slices** — panel demo Dec 12 cloud Chromium 5/5 checks, 3 completed Ember calls, 3 scripted questions (partial blocker, scoped follow-up, abstention), in-memory fixture **not** Postgres and not the frozen corpus; harness slices Dec 11 (finish/retrieval-repair/server) each single-question-class checks. | **Live gate unverified for Ember; Spark live evidence is diagnostic and below literal targets if they were applied to it.** |

## Prior live results — what they do and do not establish

- **Spark held-out live (Dec 7, `final-measurement-results.json`, verified by recompute):** 40/40 measured, 35 provider-exercised + 5 deterministic-only, 0 provider failures, 73 attempts in that run. Overall literal `factualSupport` 28/40 and citation integrity 40/40 for both deterministic and live-enabled; provider-exercised subset 25/35 literal, 35/35 citation. The runner's printed `liveFactualSupport 25` and `abstain 1/4` are exercised-subset counts (reviewer correction in `PHASE_2-FINAL-MEASUREMENT.md` supersedes the misleading comparison). Ledger: that artifact records 72→145 attempts / USD14.50 reserved of USD20; later correction (`49d91b7`, START_HERE) puts cumulative at **at least USD18.50/20, actual billing unknown**, after a truncated-ledger restoration. The on-disk `meta-live-ledger.json` still reads 145 / USD14.50. This assessment neither reconciles nor edits it. Paid runner remains disabled pending owner reconciliation.
- **Ember slices (Dec 11–12):** real panel → real server → Ember answered the scripted Alpha/Beta partial, scoped owner follow-up, and unknown abstention (Dec 11 local 5/6 attempts; Dec 12 cloud 3 completed calls, 5/5 assertions, `overallPass=true`). Retrieval-repair and server-integration slices verified two-project `answer`/`partial` on the in-memory harness; one `answerV2` attempt was incomplete at the 4000-token smoke cap (effort `max`) and fell back deterministically; live extraction was not verified there; a delivery attempt total of 9–11 vs a cap of 8 was disclosed in that report. None of these is a frozen-corpus (80/40) evaluation, a Postgres evaluation, or a support-precision measurement.
- **Cloud Postgres (Dec 12, `7b148b8`):** saved-plan replay, zero provider calls, 6/6 expected kinds with Initech explicitly missing where lacking — real-Postgres FTS/structured evidence for those six multi-project cases only, not a corpus score.

## Highest-impact remaining product gap

**Multi-intent composition.** The release story (§2) is one question with several intents (why delayed + who owns + what changed); fresh evidence shows the composer still mishandles exactly that shape in the deterministic path:

- `eval-q-025` (held-out, "status … owner … and recent changes?"): the fresh answer contains status + three owner claims and **no history/change claim at all** — the recent-changes intent is silently dropped (`lexicalCoverage 0.2`, claims = 4, no `change:` evidence). The Spark live run added the history claim for this case; the deterministic/current path does not. `eval-q-030` does include a history claim, so coverage is inconsistent case-to-case.
- Realistic why-delayed cases `r10`/`r12`: the answer appends the identical meeting statement **three times** (three duplicate `Meeting statement:` claims) — multi-evidence answers are concatenated without dedup/composition, which the strict per-claim scorer rejects and a user reads as noise.

By contrast, the largest literal-failure family is **not** a product gap: owner_lookup 0/6 held-out and approver cases `q-068`/`q-072` (and realistic `r03`/`r04`/`r06`) fail only because gold facts require `eval-person-*` ID literals while the product correctly renders human names (mapping verified above). Eight of the ten held-out expected-answer literal failures are this artefact (6 owner + 2 approver; the two multi-intent current_status failures also embed owner-name facts, so the artefact overlaps them). I report the unadjusted 69/99 figure as the gate evidence and flag the artefact for a lead-owned scorer/gold decision — I do not subtract it to manufacture a pass. Excluding artefact-only cases would be post-hoc denominator surgery on held-out data.

**Highest-impact evidence gap (why G2 still cannot pass, distinct from the product gap):** there is no live-model run of the current Ember configuration over the frozen corpus and no human-labelled claim-support sample at any denominator. Until a lead authorises and budgets that run (ledger reconciliation first), every live-quality row above stays unverified no matter how clean the deterministic kind handling (120/120 kind-correct fresh) looks.

## Limitations

- Literal scorer ≠ semantic quality: paraphrases fail (`q-030` history wording), extra claims are uncertified (`claimSupport null`), bundled claims can pass/fail on co-location rules (realistic scorer).
- Recall@5 for current V2 has no established runner measurement; do not quote `0` from the V2 runners as retrieval performance.
- Dev per-category literal breakdown is not printed by the established dev runner (aggregate only); held-out per-category above is from the regenerated fresh artifact, recomputed by script.
- Held-out split was previously consulted; dev+held literal agreement (both 69.7% answer-kind) is not independent generalisation evidence.
- Panel/Postgres Dec 12 evidence covers 3 scripted panel questions and 6 replay cases, in-memory (panel) and saved-plan (Postgres) respectively — not the frozen corpus, not fresh live Postgres answers.
- No full test suite, e2e, DB, or browser suite was rerun in this assessment; scope was the established frozen-corpus runners plus the eval unit suites (69/69). The running demo was not disturbed, restarted, or queried through its Ember budget.

## Checkpoint (AGENTS §8 format)

```
Work package / gate: V2-2C.3 frozen evaluation and V2-G2 review (Phase 2 Ask)
Status: partial — V2-G2 NOT passed (live semantic quality unverified; literal answer-kind 69/99 < 80% target; Recall@5 for V2 unmeasured)
Done:
- Read AGENTS/START_HERE/PHASE_2_ASK/master §2/§5/ARCH 12.5–12.6, 0B.3 G0 targets, COMPLETION and FINAL-MEASUREMENT (reviewer-corrected) reports, Ember panel/cloud artifacts at 7b148b8.
- Fresh deterministic held-out 40 via final-measurement-runner --offline-only (exit 0): factualSupport 28/40, citationIntegrity 40/40, kinds answer33/abstained5/clarification2.
- Fresh deterministic realistic 12 + frozen dev80/held40 comparison via realistic-evaluation.ts (exit 0): realistic 7/12 (3 scorer name-literal artefacts, 2 duplicate-statement product failures); frozen V2 supported dev 56/80, held 28/40, citation 120/120, clarification dev4/4 held2/2.
- Fresh eval suites: 69/69 passed (exit 0).
- Recomputed per-category/denominators and prior Spark live totals (28/40 overall, 25/35 exercised, 73 calls, 160950 tokens) from artifacts by script; no provider calls, no ledger edits.
- Identified highest-impact product gap: multi-intent composition (q-025 dropped history intent; r10/r12 triple-duplicated meeting statements).
Evidence:
- Commands/exits above; fresh artifact docs/benchmarks/v2/final-measurement-offline.json at 7b148b8 (counts identical to prior, head/timing updated).
- Prior: docs/benchmarks/v2/final-measurement-results.json (Spark held-out live), cloud-dec12-postgres.json (6/6 replay, 0 calls), ember-panel-demo-result-2026-12-12T12-26-51-611Z.json (5/5 checks, 3 Ember calls, in-memory).
Deviations: none on scope. No new framework, no scorer/corpus/product edits, no tuning to held-out, no Phase 3, no deployment. Realistic 7/12 vs prior 12/12 reported as-is.
Files changed outside "Owns": none beyond this task's report, its regenerated offline evidence artifact, and the START_HERE checkpoint bullet. All untracked user files untouched; running :5173/:2567 demo untouched.
Requests:
- Owner/lead G2 decision: reconcile the Spark ledger (file 145/USD14.50 vs corrected cumulative >=USD18.50/20) before any further paid run.
- Lead decision (not done here): whether to version the scorer gold for owner-name literals (eval-person-* vs human names) — changing it now would invalidate comparability; no held-out tuning in this task.
- Authorise, if wanted, one bounded live Ember frozen-corpus run (dev first, held-out untouched by tuning) plus a human claim-support sample at published denominators.
How to verify:
- pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/final-measurement-runner.ts --offline-only   # expect 28/40, 40/40, exit 0 (provider keys unset)
- pnpm --filter @office/server exec tsx src/eval/realistic-evaluation.ts   # expect deterministic 7/12 + frozen dev 56/80 held 28/40, exit 0
- pnpm --filter @office/server exec vitest run src/eval/   # expect 69/69
Open questions: numeric latency/cost budgets never frozen at G0; semantic/vector retrieval scope decision still open from G1 (FTS+structured only, no measured vector gain claimed).
Next: STOP at V2-G2 for owner/stronger review. Phase 3 not started. First-release candidate remains local/deterministic only.
```

## How to verify (no secrets, no spend)

```powershell
$env:LLM_API_KEY=$null; $env:LLM_MODEL=$null; $env:LLM_BASE_URL=$null
pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/final-measurement-runner.ts --offline-only
pnpm --filter @office/server exec tsx src/eval/realistic-evaluation.ts
pnpm --filter @office/server exec vitest run src/eval/
```

*No API keys, tokens, connection strings, prompts, or private record text appear in this report; only synthetic IDs, counts, timings, and token totals from retained artifacts.*
