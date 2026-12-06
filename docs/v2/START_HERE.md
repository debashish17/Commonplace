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

- **Database release check (2026-12-07):** `docs/reports/v2/PHASE_2-DATABASE-RELEASE-CHECK.md`.
  Bounded DATABASE_URL/.env.local/supabase/docker/ssh/ly check: DATABASE_URL not set, .env.local no DATABASE_URL/SUPABASE, docker not found, ~/.ssh/config not found, ly not found, supabase needs SUPABASE_ACCESS_TOKEN — no usable local or remote DB (not just local Docker). Prepared pps/server/src/ask/v2/postgres.historical.test.ts (isolated hist-* workspaces, withUser RLS, history_snapshots + udit_log per workspace_id/ow_id, skV2Question per-target, two-user freshness) — itest run on this machine 1 passed | 5 skipped (explicit [postgres-historical] skipping, not 6 passed). 	sc/eslint 0, historical.test.ts 10/10, src/ask/v2 48/48 retained.

- **Historical Ask — usable desktop demo (2026-12-07):** `docs/reports/v2/PHASE_2-HISTORICAL-ASK.md`.
  Per-target `after.targetDate` provenance (`table/row/workspace` + `ts≤asOf`), `InMemory` `historySnapshots` + `Repo.snapshots?` (workspace `withUser` RLS, `Postgres` added by reviewer), `valueAsOf` per-row, no `m.targetDate` mutation, `facts` uses historical date, `coverage` honest gap when no snapshot. Fixture `apps/server/src/dev/historicalFixture.ts` opt-in `HISTORICAL_FIXTURE=1` seeds `WORKSPACE_ID` `Alpha` (`Go-live` `2026-11-01`→`2026-11-15` Alice `2026-10-10` →`2026-11-22` Bob `2026-10-20`, rejected `2026-11-30`, pending `2026-12-01`, tasks `Backend API` blocked `Waiting on vendor`/alice) + `Beta` (`2026-11-10` no history) via `index.ts` + `playwright.config.ts` (`V2_ENABLED=1`, `HISTORICAL_FIXTURE` forwarded only when `=== "1"` else `"0"`, `e2e` skips when not `1`). Panel walkthrough `e2e/historical-ask-panel.spec.ts` now `640→1440×900` hybrid (load `640×360` for SwiftShader, then `1440×900`, dismiss `Call` + collapse `.pan-drawer` via real clicks before `freezeRender`) — `HISTORICAL_FIXTURE=1` **1 passed (3.2m)** `01 current 2026-11-22`, `02 blocker`, `03 owner alice/bob`, `04 past 2026-11-15 as of 2026-10-12` (`Change 000…001` Alice), `04b current after past` still `2026-11-22` (no mutation), `05 interval` two approved, `06 approver bob`, `07 before-history` abstained, `08 two-project` `Alpha`+`Beta` missing (readable `1440` screenshots `docs/screenshots/historical/01-08.png` 9); clean `e2e/demo.spec.ts` with `HISTORICAL_FIXTURE=0` **1 passed (12.5m)** Acme `15 Nov`→`22 Nov` (separate server, not claimed from fixture run). `historical.test.ts` 10/10, `src/ask/v2` 48/48, `tsc`/`eslint` 0, no paid calls. **Reproduce (PowerShell):** `$env:HISTORICAL_FIXTURE="1"; $env:V2_ENABLED="1"; npx pnpm exec playwright test e2e/historical-ask-panel.spec.ts --project=chromium` (5190/2590, `VITE_API=http`, 3.2m, 1440×900 readable) + clean `$env:HISTORICAL_FIXTURE="0"; npx pnpm exec playwright test e2e/demo.spec.ts --project=chromium` (12.5m Acme 15 Nov→22 Nov, no Alpha/Beta); or `$env:HISTORICAL_FIXTURE="1"; $env:V2_ENABLED="1"; npx pnpm dev` → http://localhost:5173/?name=Maya (5173/2567). **Remaining:** real-DB `history_snapshots` `withUser` RLS (`DATABASE_URL` not set, `docker` not found) + two-user freshness. **Reproduce:** `$env:HISTORICAL_FIXTURE="1"; $env:V2_ENABLED="1"; npx pnpm dev` â†’ `http://localhost:5173/?name=Maya` â†’ ask 1â€“6; or `npx pnpm exec playwright test e2e/historical-ask-panel.spec.ts --project=chromium`. **Remaining:** real-DB `history_snapshots`/`audit_log` with `withUser` RLS verification (`pnpm db:start`), live two-user freshness (`pnpm test:e2e` full), no new migration.

- **Usefulness repair (2026-12-05):** `docs/reports/v2/PHASE_2-USEFULNESS-REPAIR.md`.
  Safe consolidation (exact text+evidence, keep statement authority, distinct projects/tasks/dates/negations/pending) replaces unsafe first-date/normalized-blocker merging; 7 usefulness regressions pass, held-out 4/4, fair offline replay shows 12/14 same as deterministic except 2 extra verified facts (u-04 Go-live, u-05 history). No new paid calls (60 attempts/$6 reserved/$14 remaining). Next: Codex review.

- **Answer usefulness (2026-12-05):** `docs/reports/v2/PHASE_2-ANSWER-USEFULNESS.md`.
  14 NEW questions (10 dev + 4 held-out) specified independently; bounded live (20 new attempts, 60 total, $6 reserved/$0.019 actual, $14 remaining) shows correct clarifications/abstentions, names, and 3 extra-fact cases (u-04 Go-live, u-05 history) with single blocked consolidation (10/12) now. Held-out 4/4 correct. Focus filter + prompt + equivalent-fact consolidation applied and verified offline. Next: Codex review.

- **Live retest (2026-12-05):** `docs/reports/v2/PHASE_2-LIVE-RETEST.md`.
  Bounded retest (19 new attempts, 10/10 canonical plans, 8/12 adopted vs 4 fallback) after alignment. Cumulative $20 ceiling, $4 reserved ($0.013 actual), $16 remaining. Owner names Sara Kim/Maya Chen etc., but extra owners/history and statement+blocked duplication reduce focus; small prompt+renderer focus fix applied and replayed offline. Frozen dev 56/80, held-out 28/40 (nameâ†’ID substitution explains old 70/34). Artifacts `meta-live-retest-results.json` + ledger preserved. Next: Codex review.

- **Live alignment (2026-12-05):** `docs/reports/v2/PHASE_2-LIVE-ALIGNMENT.md`.
  Strict planner vocabulary (11 canonical intents, prompt/schema/execution aligned), authoritative project augmentation for dates/counts, per-assertion filtering, and person-name rendering (Tom Alvarez/Sara Kim). 11 new live-fixture tests verify strict rejection of old free-form plans and adoption of milestone-only/task-only citations; server 398 passed (62 skips), shared 161 passed, planner/assertion regressions green. Fixtures `meta-live-results.json`/`meta-live-analysis.json` remain immutable. No new paid evaluation; next: Codex review.

- **First authorized live evaluation (2026-12-04):** `docs/reports/v2/PHASE_2-META-LIVE-2026-12-04.md`.
  Meta Spark 1.3 Contributor, US$5 ceiling; 21 attempts including smoke, known
  token cost ~$0.00675 plus one unknown timeout. All 12 final outputs equal the
  deterministic baseline; 9/10 plans map to no supported intents. Fix actual
  planner/validator mismatches using saved real response fixtures, then measure
  useful adoption. No live-quality/release gate closed by this result.

- **Latest review:** `docs/reports/v2/PHASE_2-37d667d-review.md`.
  Real-provider adapter cap and cancellation now pass the fake-HTTP probe;
  14 focused tests pass. Scorer still ignores revisions/extras and accepts arbitrary
  clarification pairs. Reserved timeout allowance is mislabelled actual usage;
  input accounting omits actual prompts/schema. No paid calls made.

- **Latest review:** `docs/reports/v2/PHASE_2-952ef92-review.md`.
  Committed code still lacks MetaLlm cap/signal/usage forwarding; actual fake-HTTP
  probe confirms uncapped, uncancelled transport. Scoring requirements remain
  incomplete. Reviewer fixed duplicate method/outdated constructor compile errors.
  Do not treat the builder's successful cooperating fake as provider verification.

- **Latest evaluation review (2026-12-04):** `docs/reports/v2/PHASE_2-348db2b-review.md`.
  Assertion adoption stays accepted. Six harness tests pass, but independent fake
  probes show output over budget and provider work continuing after timeout.
  Scoring loses citation revisions/claim binding. Finish transport-level limits
  and realistic scoring before paid evaluation; current 12/12 is a limited diagnostic.

- **Integrated submission (read FIRST):** `docs/reports/v2/PHASE_2-ASK-V2.md`.
  Realistic evaluation now scored, isolated and budget-enforced; 12/12
  deterministic passed with full citations and revisions. Live requires
  --live plus explicit call/token/time limits; harness records usage
  and enforces timeouts. Overall gates remain partial.

- **Latest independent review:** `docs/reports/v2/PHASE_2-d3e6897-review.md`.
  All five assertion adoption paths verified. Server focused checks: 39 passed,
  4 DB-dependent skips; shared contract: 3 passed. The 12-question runner executes
  but lacks gold scoring, isolated mode context and enforced live spend limits.
  Complete evaluation preparation next; no further assertion review loop.

- **Latest independent review:** `docs/reports/v2/PHASE_2-200000f-review.md`.
  Both prior product probes are fixed. Reviewer retained omitted deterministic
  facts to prevent losing individual owners, restored the 50-assertion bound,
  and added an adoption/completeness regression. 34 focused tests pass.
  Approved-change positive adoption is still not established by the submitted
  test; live-model/release gates remain open. Older findings below are historical.

- **Latest independent review (2026-12-03):** `docs/reports/v2/PHASE_2-30b6a0a-review.md`.
  31 focused tests pass, but independent product probes still show lost intents
  and another project's milestone accepted as a citation. Positive adoption for
  all five kinds is not demonstrated by the submitted tests. Continue the same
  integrated AI assignment; do not treat the builder's closure claims as acceptance.

- **Latest assertion review:** `docs/reports/v2/PHASE_2-assertion-review.md`
  (review of 1a1bd76). Reviewer fixed provider-schema/rendering/citation wiring;
  28 focused tests, server typecheck and lint pass. Positive model adoption is
  now explicitly tested. Subject/citation binding and answer completeness remain
  open; injected tests are not live-model quality evidence. Earlier reviews below
  are historical. No Phase 3 started.

- **Latest model-path review:** `docs/reports/v2/PHASE_2-model-path-review.md`
  (3bd8abf). Known injected phrases rejected, but omitted count qualifiers and
  unsupported completion still reach UI. Next single AI task: typed assertions
  checked against structured facts and rendered with their citations. Avoid
  further regex patch rounds; keep live free-form prose gated until verified.

- **Latest review:** `docs/reports/v2/PHASE_2-product-rereview.md` (c8b677a).
  The six earlier product probes now work. Reviewer contained a remaining model
  grounding hole (negated facts/invented small counts) by keeping independently
  composed answer semantics; live free-form paraphrasing stays unverified.
  Continue model-backed answer-quality work, not infrastructure review loops.
  Earlier product findings below are historical; use this newer review first.

- **Latest AI review:** `docs/reports/v2/PHASE_2-product-review.md` (fed0ec7).
  Existing demo works, but independent product probes fail multi-project queries,
  counts, general follow-ups and unsupported model-narrative rejection. Complete
  its single integrated AI assignment. Do not return to infrastructure polishing.
  The 82.5% figure is a fixture diagnostic, not general/live-model acceptance.

- **Current priority (owner instruction, 2026-12-02): AI answer improvements.**
  Integrated submission (read FIRST): `docs/reports/v2/PHASE_2-ASK-V2.md`.
  Assertion flow complete: subject/value/authority/revision binding, strict
  Zod runtime + provider schema derived from it, completeness preserved
  (requested facts, per-project scope, intent families) with fallback intact.
  Positive adoption tests for all five kinds green; negatives cover wrong
  subject, unrelated/stale citations and incomplete comparisons.
  Live-model quality and embedding choice remain unauthorised. Overall gates
  remain partial. Sandbox checks from the previous commit stand; the sandbox
  certificate expired during this pass and its checks were not rerun.
  b825430 lifecycle fixes reviewed, one membership check restored by reviewer;
  cloud targeted checks 28 passed, 3 expected fallback skips, typecheck/lint pass.
  Stop infrastructure review loops. Integrate needed history/freshness with the
  Ask flow; evaluate actual answers/citations against the old pipeline. Overall
  gates remain partial. The older checkpoint entries below are historical.

- Previous independent review: `docs/reports/v2/PHASE_1-indexing-repair-review.md`
  (0da357c, 2026-12-02, read FIRST). Its three blocking findings (publication
  fencing, durable deletion, attempt limits/backoff) are closed by the
  builder submission below; re-review once with concurrency evidence.
- Builder submission: `docs/reports/v2/PHASE_1-indexing-lifecycle-repair.md`
  (2026-12-02). Claim tokens + atomic one-transaction `publish`, persistent
  per-source deletion fence with advisory locking, crash limits enforced at
  claim time, and retry backoff with injected clocks. Reviewer's probe now
  reports `expiredCompletionAccepted:false, attempts 3/3 failed,
  liveChunksAfterDeletion:0`; full server suite in the cloud sandbox: 62
  files, 380 passed, 11 skipped. Remaining Phase 1 items: historical
  coverage/snapshot integration, source freshness, embedding/vector
  acceptance. No Phase 2.
- Previous verification: `docs/reports/v2/PHASE_1-cloud-review.md`.
  Code at d5400ab: cloud Chromium demo passed; typecheck/lint passed; fresh
  Postgres checks 45 passed, with 8 expected DB-unavailable placeholders skipped.
  Its basic job-completion defect is fixed, but lifecycle blockers remain per
  the independent review above; its other
  items (blocker 3) remain open. The dec1f28 review below is historical and
  must not override this newer evidence.

- Branch: `codex/v2-0a-baseline`; original tag: `v2-baseline-d6ed27f`.
- Phase 0 corrections are committed in `7799e9d`; scorer `v0-corpus-4`
  distinguishes fixture diagnostics from unverified semantic quality. Saved
  serial checks and original demo passed; environment/live-quality gaps remain.
- Phase 1 completion was submitted through `dec1f28` and rechecked. Lead review:
  `docs/reports/v2/PHASE_1-review.md`. Phase 1 is **partial**, not ready for Phase 2.
  Read the review's â€œCurrent recheckâ€ first. Complete one real approval-to-outbox-
  to-worker-to-evidence-to-SQL-query flow; the report distinguishes missing code
  from missing environment evidence. Small wiring/history guards are fixed.
- Small excerpt-offset and authoritative-context-selection fixes were completed
  during review. Use the review's verification section for current results.
- Dependencies/browser are installed and Git identity is configured locally.
  Check existing state before installing or configuring anything; preserve edits.
- Local DB execution and embedding-provider configuration remain prerequisites
  for their respective acceptance checks. Do not convert skipped tests into passes.
- Next assignment: complete Phase 1 against its brief and the consolidated review.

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
