# Commonplace V2 â€” one-task handoff

Updated 2026-12-02. This is the entry point for implementing V2 in small sessions
with a cheaper coding model. The owner requested this workflow; it does not select
a model automatically or start other agents.

## Product and rules in one page

Commonplace is a fixed-isometric office with shared project/customer records.
Meetings propose changes, a person approves them, and Ask answers from evidence.
V2's first release improves multi-project and historical answers. Preserve the
existing office and exact Acme fixture demo. Retain TypeScript, pnpm, React/R3F,
Colyseus, Zustand, Supabase/Postgres and shared Zod contracts. No autonomous AI
record writes, unrestricted model SQL, invented sources or secret logging.

Read AGENTS.md first. For this workflow, then read this file, ONE phase brief,
its named architecture sections and prerequisite reports. Read implementation
files on demand. The master design is `docs/V2_IMPLEMENTATION_PLAN.md`: consult
sections 4â€“5 when a contract/evaluation question requires them, rather than
loading every historical document. Locked decisions remain authoritative.

## Current checkpoint

**Cloud-first development, 13 December 2026.** The owner's laptop is resource constrained. Run Commonplace servers, builds, databases, model integrations, browser automation and performance workloads in Docker Agentic Cloud by default. Use the existing authenticated CLI directly. Before a demo run `node scripts/cloud-demo.mjs` from the repo root. This wakes the existing machine and checks or starts its demo. No manual restart or local server is needed. See [cloud workflow](CLOUD_WORKFLOW.md) for the difference between the demo and tests of current code.

**13 December 2026 — Phase 4 started with owner approval.** V2-4A.1 owns measurement tools and reports. See [Phase 4](PHASE_4_PERFORMANCE.md). G2 and formal G3 acceptance remain open. The [Phase 3 report](../reports/v2/PHASE_3-MEETINGS.md) includes the isolated Postgres check and follow-up review. [Live meetings](PHASE_3B_LIVE_MEETINGS.md) are planned separately. Older checkpoints below are historical.

- **December 12 — Phase 3 is active.** The owner explicitly approved proceeding after the G2 review with outstanding checks deferred. G2 remains partial. The current retrieval measurement may finish separately and does not block meeting work. See PHASE_3_MEETINGS.md and PHASE_3_DELIVERY.md. Earlier stops at Phase 2 are historical. No release or production deployment approved.

- December 12 — **Phase 3 (V2-3A) implemented, stopped at V2-G3 for review** (Ember only): transcript → grounded evidence-backed proposals → human approval/rejection → records, in the real drawer UI. Evidence required for arbitrary transcripts (explicit Acme fixture exempt and byte-identical), owners/dates grounded in their own quotes (unsupported stripped + unresolved), conflicts/suggestions flagged with unsafe approvals blocked, atomic single-winner idempotency in both repos. Live Ember unseen evaluation: F1 0.889 (≥85% target), kind 1.0, zero invented owners/dates, span validity 11/11; dev diagnostic weaker (F1 0.762, known kind/duplication variance). Browser + e2e evidence captured; Postgres execution of the new migration unverified (no local DB this session). See docs/reports/v2/PHASE_3-MEETINGS.md. No Phase 4 started.

- December 12 — 2C.3 retrieval measurement (Ember only, 0 provider calls): optional content-free observer in `askV2Question` captures actual authorised ranked evidence before rendering; existing `v2run` dev runner now measures real Recall@5 (frozen scorer/gold/held-out untouched). Baseline dev 94/134 (70.1%; history 2/28, why 0/6, rejected 0/4 — any-rank 132/134, i.e. ranking-cutoff misses) → general intent-aware ranking fix in `ask/v2` → **132/134 (98.5% micro, 97.0% mean/case), every category ≥92.9%**, answers unchanged vs G2 dev baseline. Remaining misses: 2 approve-provenance follow-ups (runner does not seed prior turns; product path unit-tested). Claim-support (human), live Ember and held-out recall remain unmeasured — **V2-G2 still not passed**. See `docs/reports/v2/PHASE_2-2C3-RETRIEVAL-MEASUREMENT.md` and `docs/benchmarks/v2/retrieval-dev.json`.

- December 12, 7b148b8 prerequisite — 2C.3 G2 assessment (Ember coding only, zero provider calls, no ledger edits): fresh deterministic frozen-corpus runs exit 0 — held-out 40 literal 28/40, citation-ID 40/40; dev 56/80, held 28/40, citation 120/120, kind handling answer 99/99, abstain 15/15, clarification 6/6; eval suites 69/69. Answer-kind literal 69/99 (69.7%) is below the ≥80% G0 target, claim support remains null/unverified, V2 Recall@5 is unmeasured by the established runners, and realistic diagnostic is now 7/12 (3 owner-name scorer artefacts + 2 duplicate meeting-statement cases). Highest-impact product gap: multi-intent composition (q-025 drops the history intent; why-delayed repeats one statement 3×). Prior Spark live held-out was 28/40 overall (25/35 exercised) and Ember live evidence remains small in-memory slices, not a frozen-corpus run. **V2-G2 not passed; Phase 3 not started.** See docs/reports/v2/PHASE_2-G2-ASSESSMENT.md.

- December 12, 3ad0e29. Docker Cloud access works through sbx --cloud exec and cp. Cloud Chromium passed all five panel checks using the published web and API ports with the in-memory Alpha/Beta demo. The final run used three completed Ember calls, down from five. Separate real Postgres replay verified Acme retained and Initech explicitly missing with zero provider calls. See docs/benchmarks/v2/cloud-dec12-postgres.json and ember-panel-demo-result-2026-12-12T12-26-51-611Z.json. Earlier SSH blockers are superseded. Next is the broader G2 quality assessment. No phase closure yet.

- December 11 Ember panel demo (muse-ember-1.1 only): the real Ask panel in Chromium answered through the real local server to Ember — two-project Alpha/Beta blocker `partial` with visible citations and Beta named missing, scoped owner follow-up, unknown-project abstention; 5/6 attempts (all completed, journaled before dispatch), screenshots + result artifact retained, app left running on loopback (5173/2567, 1 attempt left in that process). In-memory labelled fixture only — NOT Postgres; cloud replay/G2/vector gates remain open. See docs/reports/v2/PHASE_2-EMBER-PANEL-DEMO.md.
- December 11 Ember retrieval repair (muse-ember-1.1 only): live two-project miss fixed — generated FTS phrases decomposed into bounded single terms plus per-project name-term queries with per-project buckets (explicit links still gate attribution). Offline: 3 new regression tests (bundled/entity/omitted plans) fail→pass; ask/v2 suite 68 passed/5 Postgres skipped, typecheck + scoped lint pass. Single bounded live check (4/6 attempts, ask-only): `overallPass=true` — Acme+Globex `answer` with verbatim statement citations, Initech `partial` retained; artifact `ember-retrieval-repair-2026-12-11T15-58-51-133Z.json` with plan/FTS diagnostics + pre-dispatch journal. Reviewer transport/body fixes and all prior artifacts preserved; cloud Postgres replay still unverified (SSH). See docs/reports/v2/PHASE_2-EMBER-RETRIEVAL-REPAIR.md.
- December 11 Ember server integration (muse-ember-1.1 only): product `createLlm` now serves Ember via the Responses transport behind the existing `LlmClient` (all ops; Spark Chat Completions retained for existing configs; `LLM_TRANSPORT`/`LLM_REASONING_EFFORT` env wiring; ARCH 12.5 clarified). Local `.env.local` switched to Ember (ignored by git). Focused tests 34 pass, full server suite 451 pass/73 skipped, typecheck+touched lint pass (full lint has 39 pre-existing errors in untouched files). Live Ask verified through the real factory→pipeline path (two-project `answer` with excerpt/offsets; partial naming Initech); one `answerV2` attempt incomplete at the 4000 smoke cap under effort `max` → deterministic fallback (artifact `overallPass=false`, retained). Live extraction unverified (one incomplete attempt, not rerun); delivery attempt total 9–11 vs cap 8 after a lost run-1 artifact — disclosed in the report. Historical Spark ledgers untouched (at least USD18.50/20); cloud Postgres replay still unverified (SSH). See docs/reports/v2/PHASE_2-EMBER-SERVER.md.
- December 11 Ember finish (muse-ember-1.1 only): multi-project story verified locally — separately cited two-project blockers (current task vs linked meeting statement) and partial preserving the supported project while naming the missing one; 22 focused tests pass (18 prior + 4 new), scoped lint and typecheck pass. Live Ember Responses evaluation on the in-memory harness returned answer/partial correctly (6 Ember calls incl. probe, tokens in PHASE_2-EMBER-FINISH.md); model-rendered statement citations now preserve excerpt/offsets. Cloud SSH rechecked once still Permission denied (publickey), so the corrected Postgres replay remains unverified; G2/vector gates remain open, paid Spark runner stays disabled, historical reservations untouched (at least USD18.50/20). See docs/reports/v2/PHASE_2-EMBER-FINISH.md.
- December 11 review of 5b6533f: multi-project blockers implemented, but missing-evidence demonstration remains unverified because its fixture was incorrectly linked. Reviewer corrected fixture and prepared a zero-call replay; cloud SSH now returns Permission denied (publickey). See PHASE_2-5b6533f-review.md.
- Spending correction supersedes older totals below: delegate truncated 28 attempts to 18. Restored ten unknown reservation entries conservatively; cumulative at least USD18.50/20, actual billing unknown. This task exceeded its USD2 reservation allocation. Paid runner disabled pending reconciliation. (Ember 1.1 clarification superseded by PHASE_2_EMBER_FINISH.md; see Ember finish bullet above.)

- Meta-only expanded retrieval now yields a meeting-only final cited answer where no-expansion abstains (saved live plan paired replay). See PHASE_2-7e61773-review.md. Statement authority, actual revision and excerpt offsets retained; no vector-search claim.
- Reviewer removed resolved entity-name terms from expansion queries for Postgres all-term FTS compatibility; 26 focused tests passed. Refreshed SSH on 2026-12-07 enabled actual Postgres acceptance: original queries find no evidence; saved Meta expansion changes abstention to an exact cited meeting statement. See PHASE_2-META-RETRIEVAL-POSTGRES.md and meta-retrieval-postgres-result.json. Zero new provider calls.
- Browser integration and initial milestone history were accepted with real cloud evidence. Overall prior live/baseline literal scores each28/40, authorised-ID citations40/40; broad quality/vector gates remain open.
- Meta only, no Bedrock. Budget USD15.70 conservative reservation of USD20, no new spend in review. No Phase3/deployment. This retrieval integration slice is accepted; broader live usefulness and original vector gates remain open.

## Previous checkpoints (historical — retained, not current)

- **Persistent browser (b01e5b5, 2026-12-07):** `docs/reports/v2/PHASE_2-PERSISTENT-BROWSER.md` + review `docs/reports/v2/PHASE_2-b01e5b5-review.md` (accepted slice, 1 passed 4.3m, exact UI approve, `receipt-history approved`, isolation `true`). Review follow-up at `f87d26a` fixed My day navigation (ApprovalsPanel 3/3) — browser rerun pending.
- **Database release check (2026-12-07):** `docs/reports/v2/PHASE_2-DATABASE-RELEASE-CHECK.md` — cloud `5e93d5e` 5 passed (was 3+2 fixed) + local 1|5 skipped, `history_snapshots` withUser RLS.
- **Historical Ask desktop demo (2026-12-07):** `docs/reports/v2/PHASE_2-HISTORICAL-ASK.md` — per-target provenance, `valueAsOf`, 9 screenshots 1440×900, `HISTORICAL_FIXTURE=1` 1 passed 3.2m + clean `demo` 1 passed 12.5m.
- **Usefulness / live alignment slices (2026-12-05):** `PHASE_2-USEFULNESS-REPAIR.md`, `PHASE_2-ANSWER-USEFULNESS.md`, `PHASE_2-LIVE-RETEST.md`, `PHASE_2-LIVE-ALIGNMENT.md`, `PHASE_2-META-LIVE-2026-12-04.md`, `PHASE_2-ASK-V2.md` (12/12 strict deterministic, budget truthful). Live quality remains diagnostic, not gate-closing; cumulative USD20 authorised.
- **Phase 1 indexing lifecycle (2026-12-02):** `PHASE_1-indexing-lifecycle-repair.md` (380 passed, 11 skipped) closed prior fencing/deletion/attempt blockers; remaining historical coverage integrated during Phase 2. See `PHASE_1-review.md` history.

- Branch: `codex/v2-0a-baseline`; original tag: `v2-baseline-d6ed27f`.
- Phase 0 corrections are committed in `7799e9d`; scorer `v0-corpus-4`
  distinguishes fixture diagnostics from unverified semantic quality. Saved
  serial checks and original demo passed; environment/live-quality gaps remain.
- Local DB execution and embedding-provider configuration remain prerequisites
  for their respective acceptance checks. Do not convert skipped tests into passes.
- Next: follow the current checkpoint above; older deterministic-only gate recommendations are superseded.

## Phase map and review boundaries

| Phase | Brief | Start condition | Result |
|---|---|---|---|
| 0 | [Baseline and evaluation](PHASE_0_BASELINE.md) | Owner already asked to start; resume V2-0A | Verified baseline and frozen evaluation |
| 1 | [Memory and retrieval](PHASE_1_MEMORY.md) | V2-G0 reviewed; phase approved | Reliable history and authorised retrieval |
| 2 | [Grounded Ask](PHASE_2_ASK.md) | V2-G1 reviewed; phase approved | First release candidate |
| 3 | [Meeting extraction](PHASE_3_MEETINGS.md) | V2-G2 reviewed; phase approved | Evidence-backed proposals |
| 4 | [Performance](PHASE_4_PERFORMANCE.md) | V2-G3 reviewed; phase approved | Measured improvements |
| 5 | [Production](PHASE_5_RELEASE.md) | V2-G4 reviewed; phase approved | Verified release |

Task IDs such as `1B.2` subdivide master package `V2-1B`; they are not permission
to start another package. Each task stops after its own report. Obtain the next
assignment before continuing. Original phase gates and package approvals apply.

Use a cheaper model for bounded coding/tests/docs once contracts are decided.
Reserve stronger review for **1A.3 before database/API implementation**, **V2-G2
before accepting first-release quality**, and **V2-G5 before public rollout**.
Owner review remains necessary at every phase gate. Escalate uncertainty about
permissions, concurrency, schema compatibility or provenance when discovered;
do not defer those decisions until after code is built.

## Copy-paste builder prompt

```text
Work in C:\Users\hp\Desktop\Commonplace.
Implement ONLY task <TASK-ID> from docs/v2/<PHASE-FILE>.
Read AGENTS.md and docs/v2/START_HERE.md, then the assigned brief and its
prerequisite reports. Inspect Git state and preserve unrelated edits.
Check prerequisites before editing. Use the exact file ownership in the task;
new integration/shared-contract/dependency edits require the assigned lead.
Write meaningful logic tests first. Do not weaken assertions or timeouts.
Run the task checks; report failures and skips accurately. Keep intermediate
task verification focused; complete AGENTS.md's full checks at package closure.
Do not install new dependencies, deploy, change hosted settings, run paid model
calls, merge, or start another task without existing authorization.
Do not spawn agents. If a design decision is missing, record the exact question
and stop that dependent work rather than inventing a contract.
Commit only authorized files on the package branch. Write a short checkpoint to
docs/reports/v2/<TASK-ID>.md. Stop and return commit, checks, blockers and next ID.
```

For continuation in the same package, reuse its branch; do not create a new
branch for every small task. Before a new package, the lead confirms dependency
commits are integrated. Never reset someone else's dirty working tree.

## Task report and cost controls

Use AGENTS.md's checkpoint fields, plus parent package ID, prerequisite commit,
exact commands/exit codes, changed files, result artifacts, unresolved decisions,
and the next task ID. Keep reports short and self-contained. At package closure
update `docs/reports/V2-<PACKAGE>.md` and run its full required checks.

- One bounded task per session. If it becomes too large, propose another split
  before changing its scope. Prefer a few files and one observable behaviour.
- Search targeted paths; don't paste entire logs or reread the whole repository.
- Save full local logs, return failing test names and concise result summaries.
- Do not repeat a passing check unless new edits or evidence justify it.
- On this two-core/8 GB machine run expensive test/build/browser jobs sequentially.
  A serial pass does not rewrite an earlier concurrent failure as a pass.
- Failed provider access or missing Docker is a blocker, not an invitation to
  replace the stack. Do useful independent assigned work, then report.
- No session should claim a whole phase is complete from its own task's tests.

## Copy-paste reviewer prompt

```text
Review <TASK/PACKAGE/GATE> at <COMMIT> without changing code.
Read AGENTS.md, docs/v2/START_HERE.md, its phase brief and completion reports.
Compare against baseline/prerequisite commit <BASE>. Inspect the actual diff
and relevant tests, not just the implementation model's summary.
Check correctness, ownership, shared schemas, authorization before retrieval,
approval atomicity, stale/deleted evidence, fixture compatibility and test scope
where relevant. Separate observed evidence from unverified claims.
Return blocking findings with file/line, required fix and regression test;
then pass/fail/unverified per acceptance item. Do not broaden scope or implement
fixes. Name the exact next task that can safely start.
```
