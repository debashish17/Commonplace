# Phase 0 — baseline and evaluation

Read: START_HERE.md; `docs/reports/V2-0A.md`; master plan sections 3, 5 and Phase 0.
For setup, read HANDOFF.md section 4 only as historical guidance: the current
machine is Windows 10, two-core i3/8 GB, Node 22.23.5, available pnpm 11.25.0
versus declared 12.8.1. Never copy the old handoff's results as current evidence.

## V2-0A: finish baseline

Owns `scripts/v2-baseline/**`, `docs/benchmarks/v2/**`, package/task reports.
Product code and existing tests are read-only. Tasks run in order.

### 0A.1 — recover exact execution state

Inspect Git, ports 5190/2590 and only relevant local processes. Read saved logs;
distinguish completed, failed and interrupted runs. Do not kill unrelated Node
processes. Verify installed dependencies/browser before reinstalling. Record the
pnpm mismatch and Docker availability. Update the report with a test matrix.
Pass: every prior check has a supported status; unknown completion stays unknown.
No application test run is required for this metadata task.

### 0A.2 — complete automated checks

Needs 0A.1. Run remaining checks sequentially with no live-provider keys in the
child environment. Typecheck/lint/build already passed on unchanged source; do
not rerun them without a reason. Recheck the observed NPC timeout in isolation,
then complete missing suite evidence. Use existing Vitest worker options, never
change tests/timeouts. Report standard-command failures separately from serial
passes. Script tests also need a result. Pass: exact totals/exits/skips recorded;
any unresolved failure keeps package partial. Do not repair product code here.

### 0A.3 — demo, database and performance samples

Needs 0A.2 or an explicit assignment to investigate a remaining independent
blocker. Run original demo spec once on a fresh fixture stack; preserve its file.
Verify health, two browsers and approval propagation. Run database tests only
with local Supabase; missing Docker blocks DB/RLS/extension acceptance. Record
hardware/browser/renderer/viewport/warm-up/sample length for performance samples.
No GPU claim from headless software FPS. Pass: package acceptance has evidence
or a clear unresolved blocker, never fabricated measurements. Stop for review.

## V2-0B: corpus and evaluator

Start only after V2-0A's required gate evidence is resolved or the owner explicitly
revises the prerequisite. Owns new `apps/server/src/eval/**`, benchmark artifacts
and reports. Do not change the Acme demo or production pipeline for easier scores.

### 0B.1 — dataset specification and deterministic fixtures

Define test-case types, seeded IDs and an injected clock. Build at least three
workspaces, five accounts, ten projects, twelve people and 200 meeting documents.
Include ambiguous names, unrelated meetings, conflicting/pending/rejected history
and private records. Label at least 120 questions (80 development/40 held-out).
Implement fixture validation tests before the generator. Pass: repeatable hash,
valid relationships, no cross-workspace links, labels separate from model input.

### 0B.2 — baseline adapter and scoring

Needs 0B.1. Add a read-only test Repo adapter and runner calling existing Ask
interfaces. Implement evidence-group recall, citation integrity, claim support,
answer coverage and abstention scoring with published denominators. Tests must
reject an always-abstain system, valid-but-irrelevant citations and missing intents.
Pass: known good/bad fake outputs receive expected scores; no production edits.

### 0B.3 — baseline report and V2-G0 review

Needs 0B.2. Run deterministic/local retrieval evaluations; run live generation
only after provider and spend authorization. Record commit/corpus/model/scorer,
stage timings, costs, skipped categories and failures. Human-check gold labels
and a sample of judged claims. Freeze quality/latency/cost targets before tuning.
Pass: reproducible baseline with transparent limitations. Missing live evaluation
is unverified, not a fixture-derived quality claim. Stop at V2-G0.

Next phase requires owner approval; no dependency/provider additions in Phase 0.
