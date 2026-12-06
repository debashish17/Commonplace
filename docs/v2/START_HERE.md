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
- **PHASE_2_FINAL_MEASUREMENT partial — candidate frozen (23649a8 / f3164f9, corpus e2ea3fea…, scorer v0-corpus-4, model muse-spark-1.3-contributor).** Deterministic held-out 40/40 measured offline (566 ms, `factualSupport 16/40`, `citationIntegrity 25/40`, `abstentionCorrect 38/40` literal-scorer; see report for name-ID limitation). Live held-out 40 **LIVE_INCOMPLETE** this assignment: `LLM_API_KEY missing` → 0 provider calls, `ledger 72→72 / 7.20→7.20`, `80/USD8` ceiling unused, `USD12.80` headroom remains; honest per-case live evidence not collected. Existing split is **not newly unseen independent data** (previously consulted). Artifacts: `docs/benchmarks/v2/final-measurement-runner.ts`, `final-measurement-offline.json`, `final-measurement-results.json` (LIVE_INCOMPLETE), `docs/reports/v2/PHASE_2-FINAL-MEASUREMENT.md`. Cloud browser: one `PERSISTENT_HISTORY=1` run at `f3164f9` (includes `f87d26a` My day fix) dispatched `2026-12-07T02:34+05:30` to `Commonplace-verify` (`user@ssh.sandboxes-cloud.docker.com`, cert valid to `2026-12-07T17:09:47Z`); **collected final exit `1 failed 5.5m` — `waitOnline` 240s `__officeNet status !== online`, snapshot `could not reach the server` (server never online), so `My day` fix remains browser-unverified at this commit; prior `b01e5b5`/`448c4d9` `1 passed 4.3m` remains last success but pre-dates `f87d26a`.** No second loop, no fresh infra. No product edits after freeze; prior artifacts retained.
- Original live quality, retrieval and historical coverage gates remain **open** — `1 failed` browser does not close them, and `16/40` deterministic scorer does not imply live quality. No Phase3/deployment.
- Next: restore `LLM_API_KEY` and rerun live 40/40 via same runner within `80/USD8` + `USD20` cumulative; investigate `PERSISTENT_ENV`/`localSupabase` wiring for `f87d26a` cloud rerun (broad fix not needed) before claiming `f87d26a` browser-verified. No further tuning loop.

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
