# Commonplace V2 — one-task handoff

Updated 2026-11-27. This is the entry point for implementing V2 in small sessions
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
sections 4–5 when a contract/evaluation question requires them, rather than
loading every historical document. Locked decisions remain authoritative.

## Current checkpoint

- Branch: `codex/v2-0a-baseline`; baseline tag: `v2-baseline-d6ed27f`.
- V2-0A is partial. Typecheck/lint/build passed. Shared tests passed serially.
  Standard concurrent tests failed; later server tests recorded an NPC timeout.
  The serial run and demo have no final result. Local database is unavailable.
- Dependencies and Playwright Chromium were installed. Check before reinstalling.
- Original product code, migrations, demo and lockfile have not changed.
- Existing root roadmap and master implementation plan were untracked at the
  original checkpoint. Inspect Git state; preserve all unrelated user edits.
- No corpus, retrieval or product implementation has begun.
- Baseline commit attempt failed because Git author name/email is not configured.
  Four baseline files are staged; no commit was created. Preserve that staging,
  and obtain the owner's intended identity rather than inventing one.
- First task: **0A.1** in [Phase 0](PHASE_0_BASELINE.md).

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
