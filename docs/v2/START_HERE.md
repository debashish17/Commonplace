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

- Initial milestone capture at d290ff5 through normal Ask; reviewer 86a5397 added ordered Postgres milestone `FOR UPDATE` locks before timestamp/capture + strict answer assertions + Ask-entry: 17 focused InMemory history tests passed. Real-Postgres verification at 707ebad (fix `m.id::text` cast): cloud Postgres `supabase_db_meta-virtual` (pinned SSH `C:/Windows/System32/OpenSSH/ssh.exe -F NUL -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -i C:/Users/hp/.ssh/docker_sandbox -o CertificateFile=C:/Users/hp/.ssh/commonplace_cloud/cert.pub` cert `2026-12-06T17:04:47`–`2026-12-07T17:09:47`, isolated `histcap-*` workspaces, separate `Commonplace-verify` at 707ebad) 6 passed — Ask captures existing milestone before first approval, `asOf` original remains correct after approval, post-approval new correct, before-capture unknown, repeated/simultaneous captures exactly one snapshot, capture vs approval never assigns stale/new to wrong revision/time, other-workspace denial; history starts at first successful Ask capture, not record creation. See `PHASE_2-HISTORY-COVERAGE.md` and `PHASE_2-d290ff5-review.md`. No paid calls, no browser rerun. Reviewer d325945 accepted milestone (no new DB rerun).
- Persistent browser integration accepted: independently verified 0d0f5da 1 passed/4.6m, DOM-click pointer-responsiveness limitation recorded (b01e5b5 accepted slice).
- Overall live-enabled/baseline literal scores each 28/40 and authorised-ID citation integrity 40/40. No broad live quality lift or semantic retrieval acceptance. USD14.50 conservative reservation of USD20, no new spend assigned. No Phase3/deployment. Corrected false `9887bc4` commit / `passed` without DB evidence to `707ebad` verified.
- **Retrieval decision prepared 2026-12-07 (bounded, no paid calls):** `docs/reports/v2/PHASE_2-RETRIEVAL-DECISION.md` audits actual embedding interface (`FakeEmbeddingClient` plumbing only), `embedding vector` column unindexed (dimension pending), jobs/worker revision-fenced but not embedding-aware, hybrid RRF not wired to Ask — distinguishes plumbing from disconnected pieces. Official provider docs checked: Meta API catalog (dev.meta.ai/models) lists Muse models but **no embedding model** — do not assume chat models support embeddings; catalog listing ≠ access. Amazon Bedrock Titan Text Embeddings V2 (`amazon.titan-embed-text-v2:0`, 1024 default /512/256, 8192 tokens) via existing AWS account is viable (docs.aws.amazon.com/bedrock/latest/userguide/titan-embedding-models.html). Recommends Option A Titan V2 1024 via Bedrock (Option B Cohere Embed English v3 1024 fallback). Integration files, migration `20261127000004_v2_vector_hnsw.sql` (vector(1024) + HNSW), capped bounded experiment (USD2.00 within USD5.50 headroom) specified — **no provider selected/called, decision required before spend**. **Offline audit** `docs/benchmarks/v2/held-out-source-audit.{json,md}` (40 cases, zero calls) exposes requested vs supplied facts with exact record/field/revision/authority, name-vs-ID literal mismatch vs real missing fact (q-025 history), missing/extra/uncertainty (claimSupport null). Raw corpus/gold/scorer/result files preserved. Split was previously consulted — leakage disclosed. Commit intended artifacts and stop.
- **Meta retrieval finish 2026-12-07 (bounded, Meta-only, bffe4aa + finish):** `docs/reports/v2/PHASE_2-META-RETRIEVAL.md` — contract `searchQueries` max3×160, planner+retrieval merged scoped `searchFts` (workspace/entity/revision-bound, cap30). Original bffe4aa showed retrieval-only gain (dev-meta-02 unique expandedHit true beyond blocked+full-question, but all `citesNewMeeting=false` due to early `claimsOut`-empty return and hardcoded `revision1` + truncated offsets). Finish fixes collection to actual `d.revision` (verified revision 2) + exact verbatim offsets (`startOffset` + `excerpt.length`), threads `statementDocs` into `buildClaims` as separate `statement`-authority verbatim claims (no mixing into task facts), meeting-only `why_delayed` now answers instead of abstaining. Paired offline replay `meta-retrieval-finish-paired.json` demonstrates same records/actors/intents/operations with toggle only expansion: “What is preventing Acme Payments Integration from progressing?” — `blockedHit=false`, `questionHit=false` (full question misses “stuck/provider API”), `expandedHit=true` via “Payments Integration stuck”, `leaked=false`; without expansion **abstained**, with expansion **answered** with single statement claim `meeting:b0eeb27a-0001-4001-8001-0000000000f1` revision 2, `startOffset 0 endOffset 94`, verbatim “Checkout is stuck waiting on the payment provider's API response — provider API still pending.”, authority `statement`, not counted as task gain. Postgres FTS not live-verified: SSH cert `2026-12-06T17:04:47–2026-12-07T17:09:47` expired, probe `Could not resolve hostname db.meta-virtual.supabase.co` — using InMemory OR stand-in, no parity claimed; FTS `plainto_tsquery` ALL-term vs OR differs. Ledger 12 attempts USD1.20 cumulative 15.70/20 headroom 4.30, finish 0 new attempts. Reproducible runner `apps/server/src/ask/v2/finish-paired.runner.ts` kept. Tests 7 passed.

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
