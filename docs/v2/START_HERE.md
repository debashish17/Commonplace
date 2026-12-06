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

- **Phase 2 completion assessment (2026-12-07, `f87d26a`):** `docs/reports/v2/PHASE_2-COMPLETION.md` — single bounded product checkpoint for Phase 2.
  Deterministic multi-project + historical Ask with second-user freshness is implemented: persistent-browser slice shows all 8 release-story behaviours (current 2026-11-22 → 2026-12-01 without reload, history two approved, `approved by Alice Persist`, past-as-of 2026-11-15, before-history abstained, two-project `partial` with `Missing evidence: HistB-…`, other-workspace `abstained|clarification`, reload retains) via real `audit_log` + `history_snapshots` with `withUser` RLS (isolated `HistA-<suffix>` names prevent `alpha` hijack). **Honest gap:** recorded cloud pass `b01e5b5` local `6a55697`/remote `448c4d9` **1 passed 4.3m** (12 containers, `supabase_migrations` 12, `POST /proposed-changes/:id/approve 200`, `receipt-history approved`, `src/ask/v2` 53/7 cloud / 48/6 local, `historical.test.ts` 10/10) **predates** `f87d26a` (`RightDrawer` restores My day default while keeping Approvals receipts accessible). `f87d26a` is verified only by `ApprovalsPanel.test.tsx` **3/3** + web `tsc 0` (reviewer at `f87d26a`); cloud browser rerun at `f87d26a` remains **unverified** — not claimed as passed. Structured SQL + FTS retrieval + deterministic claim checks are the implemented capability; vector/semantic retrieval and live-model quality are intentionally limited/unverified. Real-Postgres `postgres.historical.test.ts` **5 passed** on cloud (same DB, `hist-*` isolated workspaces, `DELETE FROM workspaces`) vs local `1|5 skipped`. Original `e2e/demo` Acme still passes clean (12.5m). Per-target `after.targetDate` provenance (`workspace/row/table + ts≤asOf`), no mutation, honest `gap`/`partial` coverage. USD20 cumulative authorisation exists; this task spent **$0**, no paid calls, no code changes, no cloud rerun — recorded execution evidence, not a fresh reviewer rerun. Model: owner switched to Meta `muse-spark-1.2`; Sonnet 5 delegation failed `Bedrock 403` (no substitute). V2-G2 **not closed** — needs one `f87d26a` cloud rerun + published gate record (live evaluation optional, see report §Finite path).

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
- Next: one `f87d26a` cloud browser rerun → publish V2-G2 gate record (deterministic-only); optionally one bounded live run. No Phase 3, no vector work, no janitor.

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
