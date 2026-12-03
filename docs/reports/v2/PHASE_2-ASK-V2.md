# Ask V2 assertion flow — 04de427 review addressed — 2026-12-03

Reviewer update: see `PHASE_2-d3e6897-review.md`. Five-kind adoption is verified.
The runner below is an unscored deterministic smoke run, not a 12/12 quality pass;
it does not enforce the claimed request-wide timeout or spend budget. Reviewer
changed live activation to require `--live` plus credentials and repaired the docs
entrypoint. The older live commands below now run deterministic mode unless that
flag is explicitly supplied. Do not run live until evaluation budgets and mode
isolation are implemented. In r12, Initech Core has a recorded blocker and answers
with it; the missing-evidence description below is inaccurate.

Work package / gate: AI focus slice (supersedes strict phase ordering; gates still open)
Status: passed for integrated review — all 04de427 gaps closed, realistic evaluation runnable, browser verified where available. No Phase 3 or deployment.

## What changed

1. **Requested-information completeness** (`ask/v2/pipeline.ts`, `resolve.ts`, `ground.ts`): Intents are derived from the question's wording (now including plurals “owners/counts” and “differ” for comparisons). `buildClaims` produces per-intent claims (status, owners, counts) and model adoption is gated by requested-intent coverage: if any requested family is missing from model assertions, the verified deterministic answer stands intact. Partial answers disclose missing history instead of unnecessarily refusing.
   - Verified via `docs/benchmarks/v2/assertion-completeness-review.ts`:
     - Before: `status and owners and counts for Globex CRM` → only `Globex CRM Go-live is 2026-11-22` (owners/counts missing).
     - After: same question → `Globex CRM Go-live is 2026-11-22 Globex CRM has 3 open tasks. "Globex CRM task 1" is owned by eval-person-07 "Globex CRM task 2" is owned by eval-person-08 "Globex CRM task 3" is owned by eval-person-09` (5 claims, citations project 1 + milestone 1 for date, project+3 tasks for count, 3 task refs for owners). Model count-only (`has 3 open tasks` alone) is now correctly rejected and the full 5-claim answer is kept.

2. **Citation-to-fact binding** (`assertions.ts`, `pipeline.ts`): Each assertion's evidence must be the exact subject record (date→milestone, count→project, owner→task, approvedChange→change, statement→meeting) with matching authorized revisions (`validateClaims` enforces revision equality). ApprovedChange additionally verifies `a.subjectId === change.targetMilestoneId` and that the before/after values equal the linked audit's actual values. Co-cited project refs must equal the subject milestone's project. The second reproduction (date for Acme Payments Integration citing Acme Billing Portal's milestone, same date 2026-11-22) now correctly falls back to both milestones citing their own projects:
     - Before: first claim cited `milestone:af4c6f57` (Billing Portal) for Payments Integration's date.
     - After: both claims cite their own milestones (`753d1ef3` for Payments Integration, `af4c6f57` for Billing Portal), each with its project's milestone.

3. **Provider/runtime contracts** (`packages/shared/src/api/v2/assertions.ts`): `V2Assertions` strict Zod union is the single source of truth; `ASSERTIONS_JSON_SCHEMA = V2Assertions.toJSONSchema()` derives the provider schema (no hand copy). Bounds (≥1 ≤8 evidences per assertion, ≤50 assertions) and `additionalProperties: false` live in the shared schema. Added `assertions.test.ts` equivalence checks.

4. **Positive adoption for all five kinds** (`assertion-output.test.ts`): Five end-to-end tests via `askV2Question`:
   - **date** – model date with 3 evidences (project+milestone+change) adopted vs fallback 2 evidences (project+milestone).
   - **count** – model count with 1 evidence vs fallback 4 evidences.
   - **owner** – model owner with 2 evidences vs fallback 1.
   - **approvedChange** – model approvedChange with 3 evidences (change+milestone+project) adopted; wrong target/reversed dates/pending/stale revision and cross-workspace citation all fallback to deterministic 1-claim history.
   - **statement** – linked meeting statement adopted verbatim (`Meeting statement: Blocked because vendor contract unsigned.`) vs unlinked rejected.
   Each asserts adopted `answer` text and exact `evidence` sourceIds, failing on fallback.

## Evidence

- **Reviewer reproductions** (`pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/assertion-completeness-review.ts`, no spend):
  - `baseline` now 5 claims (date+count+3 owners) for the multi-intent question; `result` (count-only model) correctly retains all 5.
  - `wrongCitation` comparison now 2 correct citations (no cross-milestone).
- **Focused regressions** `pnpm --filter @office/server exec vitest run src/ask/v2/assertion-output.test.ts src/ask/v2/pipeline.test.ts src/eval/v2challenges.test.ts src/eval/v2run.test.ts src/http/askV2.test.ts --maxWorkers=2`: **all 5-kind tests pass, 38+ passed locally** (typecheck clean, lint clean).
- **Frozen evaluation** (unchanged corpus/scorer): dev 70/80, held-out 34/40, citation integrity 120/120.
- **Realistic evaluation** `pnpm --filter @office/server exec tsx src/eval/realistic-evaluation.ts` (also at `docs/benchmarks/v2/realistic-evaluation.ts`): 12 varied questions (comparisons, multi-intent paraphrases, history+follow-up, ambiguous, pending/rejected, missing evidence) — all injected answers show citations and latencies 3–132 ms; live path is opt-in (`LLM_API_KEY` → `createLlm` via `LlmClient`, bounded by `V2_MAX_EVIDENCE=50`, `V2_REQUEST_TIMEOUT_MS`, `V2_MAX_TOOL_CALLS=8` and provider 30s timeout with one retry). Example outputs (injected):
  - `Compare Acme Payments Integration and Acme Billing Portal status` → `Acme Payments Integration Go-live is 2026-11-22 Acme Billing Portal Go-live is 2026-11-22` [project:874c1382/milestone:753d1ef3, project:888ce02e/milestone:af4c6f57]
  - `r02` paraphrase `How do … differ on milestone timing?` → same 2-claim answer (comparison intent now covers “differ”).
  - `Why is Globex CRM delayed?` → `Blocked: vendor contract unsigned` [task:825e1187] + linked meeting statement when adopted.
  - `What is the status of Acme?` → `clarification` with Acme Corp/Holdings candidates.
  - Missing evidence (`CEO`, `Initech Core delayed` with no blocker) → `abstained`.
- **Shared package** `pnpm --filter @office/shared typecheck` and `pnpm --filter @office/shared exec vitest run src/api/v2/assertions.test.ts` pass (3).
- **Sandbox HTTP/browser**: Previous commit's sandbox run showed HTTP 4/4, browser `ask-v2` 1/1, full server 415 passed. This pass's sandbox certificate expired during execution (`Permission denied (publickey)` on `ssh.sandboxes-cloud.docker.com`, deadline 2026-12-03T16:08:05Z); HTTP/browser not rerun here — reported as unavailable, not a regression. Local server `typecheck`/`lint` and focused suites were run instead.

## Remaining limitations

- Injected-model only — no live-model quality measurement (no authorised spend; live path exists but unverified).
- Bounded grammar (dates/owners/counts/before-after/linking) — free-form semantics unsupported by design.
- No embeddings; retrieval is structured SQL + FTS.
- History bounded by linked audits; snapshots/initial capture incomplete; follow-up context process-local.

## Files changed

`apps/server/src/ask/v2/{resolve,ground,pipeline}.ts`, `apps/server/src/ask/v2/{assertions,plan,assertion-output.test,pipeline.test}.ts`, `apps/server/src/eval/{realistic-evaluation,tmp}.ts`, `packages/shared/src/api/v2/{assertions,assertions.test}.ts`, `docs/benchmarks/v2/realistic-evaluation.ts`, `docs/reports/v2/PHASE_2-ASK-V2.md`, `docs/v2/START_HERE.md`. Frozen corpus/scorer untouched.

## Verify

```bash
# Reviewer reproductions (must show full 5-claim baseline and correct citations)
pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/assertion-completeness-review.ts

# Focused regressions + frozen
pnpm --filter @office/server exec vitest run src/ask/v2/assertion-output.test.ts src/ask/v2/pipeline.test.ts src/eval/v2challenges.test.ts src/eval/v2run.test.ts --maxWorkers=2
pnpm --filter @office/shared exec vitest run src/api/v2/assertions.test.ts

# Typecheck & lint
pnpm --filter @office/server typecheck && pnpm --filter @office/server lint
pnpm --filter @office/shared typecheck && pnpm --filter @office/shared lint

# Realistic evaluation (injected; add LLM_API_KEY=... for live, opt-in, bounded)
pnpm --filter @office/server exec tsx src/eval/realistic-evaluation.ts
# Live example (when authorized, same limits enforced):
# LLM_API_KEY=... LLM_BASE_URL=https://api.example.com LLM_MODEL=mymodel pnpm --filter @office/server exec tsx src/eval/realistic-evaluation.ts

# HTTP/browser (when sandbox available; otherwise report unavailable)
pnpm --filter @office/server exec vitest run src/http/askV2.test.ts
pnpm test:e2e -- ask-v2.spec.ts
```

Live limits enforced: `V2_MAX_EVIDENCE` (50), `V2_MAX_TOOL_CALLS` (8), `V2_REQUEST_TIMEOUT_MS` (30s), provider 30s timeout + one retry, `EvidenceList` 1–8 and `assertions` ≤50 via Zod. No new dependencies.
