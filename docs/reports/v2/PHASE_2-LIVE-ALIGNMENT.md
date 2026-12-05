# PHASE_2 Live Alignment — make the live model useful in Ask V2

Work package: PHASE_2-LIVE-ALIGNMENT (assigned task: make the live model useful in Ask V2)
Status: passed (bounded live-model integration fixes; no new paid evaluation)

## Done
- Shared planner vocabulary aligned (prompt/schema/execution). `AskPlan.intents` is now `z.enum(V2Intent)` with 11 canonical values (`project_status, account_status, owner_lookup, history_change, why_delayed, approve_provenance, pending_vs_approved, rejected_proposal, comparison, count, other`). Prompt in `apps/server/src/llm/meta.ts` lists allowed intents/operations explicitly. `resolvePlan` no longer silently maps arbitrary strings to empty intents. `AskPlan` is `.strict()` and rejects `workspace`, `sql` or unknown fields. Legacy API shape preserved (same fields, stricter values).
- Grounded rendering with authoritative linked context. Deterministic assertion rendering now augments citations: date milestones auto-include their project, count assertions via `taskProject` map allow task-only evidence that belongs to the project and then add the project citation, `approvedChange` adds its milestone. `StructuredFacts` adds `taskProject` and `personName`. `verifyAssertion` for `count` accepts project or constituent tasks (still fails closed on foreign tasks/projects). `validateClaims` continues to require revision-matched evidence; no arbitrary co-citations.
- Per-assertion preservation: `finishAskV2` filters `validAssertions` individually (`idsOk && verifyAssertion`) instead of whole-set rejection. An irrelevant extra date no longer discards a valid `approvedChange`. Completeness checks (`missingProjects`, `missingIntent`) now apply to the filtered valid set. Fallback retains all deterministic `claimsOut` not superseded by valid rendered text.
- Names over IDs: `assertionText` for `owner` renders `personName.get(ownerId) ?? ownerId` (e.g., `Tom Alvarez` for `eval-person-07`). Deterministic owner claims in `buildClaims` and follow-up `approve_provenance` now prefer `approver` name over `actorId` (`approved by Sara Kim` vs `eval-person-08`). Collected task/change values now include `ownerName`/`approverName` so lexical support (`claimSupported`) passes. No names manufactured; absent lookup falls back to ID.
- Regression fixtures kept immutable: `docs/benchmarks/v2/meta-live-results.json` and `meta-live-analysis.json` unchanged. Added `apps/server/src/ask/v2/live-alignment.test.ts` (11 tests) proving: strict planner rejects old free-form `"A comparison of milestone timing"` / `"get milestone"` etc. and accepts compliant `["comparison","project_status"]` that executes; milestone-only date now adopted with project augmentation; task-only count now adopted via relationship; valid `approvedChange` kept when extra date invalid; unsupported `eval-person-99` dropped while valid date kept; plus negatives for foreign subject, wrong revision (99), pending-as-approved, and incomplete comparison (single date for two-project comparison retains deterministic both-project answer). Positive adoption tests distinguish model adoption from fallback by evidence-length differences (e.g., date with 3 evidences vs deterministic 2).

## Evidence
- Typecheck: `pnpm --filter @office/shared typecheck` → pass (tsc --noEmit). `pnpm --filter @office/server typecheck` → pass.
- Lint: `pnpm --filter @office/shared lint` → pass. `pnpm --filter @office/server lint` → pass.
- Focused Ask regressions (sequential, laptop 2-core/8GB):
  - `pnpm --filter @office/server test -- src/ask/v2/live-alignment.test.ts` → 11 passed (new).
  - `pnpm --filter @office/server test -- src/ask/v2/assertion-output.test.ts src/ask/v2/pipeline.test.ts src/ask/v2/live-alignment.test.ts` subset → 30 passed (includes live-alignment).
  - `pnpm --filter @office/shared test` → 161 passed (including updated `v2.test.ts`).
  - Full server suite `pnpm --filter @office/server test` → 398 passed, 62 skipped (DB-unavailable placeholders), 0 failed; `v2challenges` 16 passed, `assertion-output` 8 passed, `pipeline` 11 passed. No `eval` corpus/scorer changes.
- Frozen evaluation unchanged: corpus/held-out types not modified; scorer not tuned. `buildCorpus`/`scoreCase` intact.

## Before/After (saved live responses)
- Planner vocabulary (case id 2): before `intents: ["A comparison of milestone timing"]` parsed but `resolvePlan` produced `[]` → 9/10 live plans executed as deterministic baseline. After strict `AskPlan` rejects that payload (`safeParse success false`); the compliant equivalent `["comparison","project_status"]` with `operations: ["structured_current"]` parses, `resolvePlan` yields `comparison, project_status` and `askV2Question` returns both `Acme Payments Integration Go-live is 2026-11-22` and `Acme Billing Portal Go-live is 2026-11-22` (evidence includes project+milestone).
- Date citation (cases 1,2,4,5,8,10,12): before model cited only `milestone` (e.g., `753d1ef3… revision 1`) → rendering added project name → `validateClaims` failed lexical support → whole model answer discarded → final identical to deterministic baseline. After server augments date rendering with authoritative `project` from `milestones.get(subjectId).projectId` (looked up in `byKey`), `claimSupported` passes and adoption succeeds: final claim `Acme Payments Integration Go-live is 2026-11-22` cited with 2 evidences (milestone+project) vs model's 1, verified via test `adopts a milestone-only date citation`.
- Count evidence (cases 3–4 live count had 3 tasks, no project): before `verifyAssertion` required project citation → rejected → discarded. After `verifyAssertion` checks `taskProject.get(taskId) === subjectId` and augmentation adds project citation → `Globex CRM has 3 open tasks.` adopted with 4 evidences (project+3 tasks) vs task-only input, verified.
- Whole-set rejection (case 5): before `approvedChange` valid + extra date with citation problem → `every` check failed → deterministic retained. After per-assertion filtering keeps the single valid `approvedChange` (`Go-live changed: 2026-11-01 became 2026-11-22`) and drops the bad date.
- Owner/approver names (case 6): before `approved by eval-person-08` (evidence had `approverName: Sara Kim` but answer exposed ID). After `approved by Sara Kim` (text uses `personName`, collected values include name). Owner assertions render `Tom Alvarez` etc., not `eval-person-07`.

## Deviations
- Shared contract tightened from `z.string()` to `z.enum(V2Intent)` — approved narrow edit. No `workspace`/`sql` fields added. Small prompt augmentation (allowed intents/operations list) to align generation.
- Owner name rendering now requires person lookup; absent person falls back to ID (never manufactured). This changes deterministic owner claim text (ID → name) but citation stays task-only; collected values extended to include names so lexical check passes. Challenge tests updated to use names where appropriate; ownership facts in scorer still use IDs for frozen corpus (not changed here).

## Files changed outside "Owns"
- Shared planner contract `packages/shared/src/api/v2/retrieval.ts` — approved narrow shared vocabulary change.
- No other shared contracts changed; no dependencies/services added.

## Changed files
- `packages/shared/src/api/v2/retrieval.ts` — add `V2Intent` enum, strict `AskPlan.intents`.
- `packages/shared/src/api/v2/v2.test.ts` — update planner tests for canonical intent.
- `apps/server/src/ask/v2/resolve.ts` — import `V2Intent` from shared.
- `apps/server/src/ask/v2/ground.ts` — add `taskProject` and `personName` to `StructuredFacts`.
- `apps/server/src/ask/v2/assertions.ts` — count verification via task/project relationship.
- `apps/server/src/ask/v2/pipeline.ts` — name rendering, taskProject/personName facts, per-assertion filtering, authoritative augmentation, collected values include names, approver preference.
- `apps/server/src/llm/meta.ts` — planner/answerV2 prompts list allowed vocab and citation guidance.
- `apps/server/src/ask/v2/assertion-output.test.ts` — owner expectation updated to name.
- `apps/server/src/ask/v2/live-alignment.test.ts` — new 11-test regression suite over immutable live fixtures (positive: plan strictness, date/count augmentation, per-assertion preservation, name rendering; negative: foreign subject, wrong revision, pending-as-approved, incomplete comparison).
- `docs/reports/v2/PHASE_2-LIVE-ALIGNMENT.md` (this file) and `docs/v2/START_HERE.md` checkpoint.

## Requests
- None. No new dependencies/services; lead already approved narrow planner-contract edit.

## How to verify (sequential)
```
pnpm --filter @office/shared typecheck
pnpm --filter @office/server typecheck
pnpm --filter @office/shared lint
pnpm --filter @office/server lint
pnpm --filter @office/shared test
pnpm --filter @office/server test -- src/ask/v2/live-alignment.test.ts src/ask/v2/assertion-output.test.ts src/ask/v2/pipeline.test.ts
pnpm --filter @office/server test
# offline live fixture analysis (no model calls)
pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/meta-live-analyze.ts
```

## Open questions
- Corpus expectedFacts still use raw owner IDs (`eval-person-07`); after name rendering, deterministic owner answers show names, so frozen scorer's lexical fact check for owner facts (when run against live V2) will differ until corpus/labels are intentionally updated in a future phase.
- Approver facts remain deterministic; adding a typed `approver` assertion kind would be a separate contract change (not done here, per boundaries — keep unsupported categories on deterministic path).

## Limitations
- No new paid evaluation performed; cost/latency measured only via prior live ledger (`$0.006748564` known usage, `$2.10` reserved). Frozen evaluation not re-scored as gold-scored held-out.
- Vector semantic operation remains allowlisted in schema but filtered in execution (embeddings out of scope).

## Next
- Ready for Codex independent review of this live-alignment slice; no Phase 3/start next task without owner approval. Preserve fixtures; next assignment should re-run small live comparison with new paraphrases and measure adoption/completeness/correctness/latency separately.

## Commit
- branch `codex/v2-0a-baseline`, commit `16de86f` (subject to amendment if rechecked); only task files committed, no push/merge/deploy.
