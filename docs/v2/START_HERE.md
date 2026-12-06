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

- 23649a8 intent-completeness repair accepted conservatively; independent reviewer 25 focused tests passed. Requested paraphrases and deterministic fallback are retained. Some planner-added extra detail remains; no new live quality claim.
- **PHASE_2_FINAL_MEASUREMENT — frozen held-out measured at 23649a8 (HEAD 3a25f8e, corpus e2ea3fea…, scorer v0-corpus-4, model muse-spark-1.3-contributor).** Offline deterministic held-out 40/40 (569 ms): `factualSupport 28/40`, `citationIntegrity 40/40`, `abstentionCorrect 38/40` (literal v0-corpus-4; includes workspace-scoped `corpus.changes` as authorised). Live held-out 40 **measured** via same pipeline with `MetaLlm` (`--live`, `.env.local` loaded privately): `attempted 40`, `completedLive 35` (`live_pipeline_exercised`), `deterministicOnly 5` (clarification 2 + abstained 3, 0 provider calls), `providerFailed 0`, `errors 0`, `liveFactualSupport 25/40` (25/35 exercised), `liveCitationIntegrity 35/35`, `liveAbstentionCorrect 35/35`; per-category live `current_status 8/10`, `owner 0/6`, `history 6/8`, `why_delayed 4/4`, `pending 4/4`, `rejected 2/2`, `clarification 0/2`, `abstain 1/4` (vs det `4/4` — 3 live over-answers on unanswerable). Existing split is **not newly unseen** (previously consulted). Ledger `72→145` (`7.20→14.50`, `+73 attempts / +USD7.30` this assignment, within `80/USD8` task cap and `USD20` cumulative, `5.50` headroom remains). Latency/tokens: per-case `totalMs` vs `providerMs` (e.g., `q-021 27631 vs 27516`, 3 calls, 8986 tokens) recorded in `final-measurement-results.json`. Cloud browser: one `PERSISTENT_HISTORY=1` run at `f3164f9` **collected `1 failed 5.5m` `waitOnline` 240s `could not reach server`** (infra, not navigation), prior `b01e5b5` `1 passed 4.3m` pre-dates `f87d26a`. Artifacts: `final-measurement-runner.ts` (now default offline, `--live` explicit, includes `changes` in allowlist, prior-turn usage counted, `measurementStatus`), `final-measurement-offline.json` (28/40), `final-measurement-results.json` (40 rows live), `meta-live-ledger.json` (145), `PHASE_2-FINAL-MEASUREMENT.md`. No product/corpus/scorer edits; reviewer protections preserved.
- Original gates (live quality / retrieval / history) remain evaluated on these honest denominators; `28/40` literal and `25/40` live are diagnostics, not semantic support precision. No Phase3/deployment; no duplicate browser run.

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
