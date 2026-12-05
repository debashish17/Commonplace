# Live Ask usefulness re-test — 2026-12-05

Status: bounded retest complete after alignment; live model now produces canonical plans and adopted assertions on 8/12 cases, with focused extra-fact filtering pending.

## Authorization and guardrails
- Owner raised ceiling to **US$20 total** on 2026-12-05 (replaces $5, not additional). Model: `muse-spark-1.3-contributor` at `https://api.meta.ai/v1`, SDK `openai` Chat Completions, `json_schema` primary.
- Credentials loaded via `node --env-file=.env.local` (ignored root file), never printed/committed. Only `model` and `https://api.meta.ai` origin allowed; no tools; `max_tokens` 2000; per-request UTF-8 bytes ≤100k; 45s transport timeout with `AbortSignal.any`.
- Pricing verified 2026-12-05 at https://dev.meta.ai/docs/pricing-rate-limits : **Contributor input $0.10/M, cached input $0.002/M, output $0.20/M** (Spark). Conservative reservation **$0.10 per attempt** (including failures) retained; byte/output caps, durable ledger reservation *before* dispatch, explicit retries, cancellation preserved. No provider/model switch.
- New bounded limits *this pass*: **≤30 new attempts and ≤15 minutes**, even though cumulative $20 would allow up to 200 attempts. Stop on 3 consecutive non-200 or any ≥400.

## Execution (same 12 synthetic questions, isolated contexts)
- **Original artifacts preserved**: `meta-live-results.json`, `meta-live-analysis.json`, `meta-live-smoke.json` unchanged. Separate output `meta-live-retest-results.json` (12 records) and runner `meta-live-retest.ts` added. `meta-live-ledger.json` reused, never reset: updated `authorizedUSD` 5→20, `reservedUSD` 2.10→4.00, attempts 21→40.
- **This retest**: 19 new transport attempts (1 plan + 1 assertions per case, except clarifications/CEO): cases 1–6 (2 each), 7 (0), 8 (2), 9 (1), 10 (2), 11 (0), 12 (2). No HTTP failures, no timeouts. Case times from retetest: 10.6s–18.0s for 2-call cases; median ~12.2s. Total elapsed for 12 cases ~2m05s, well under 15 min. No early stop triggered.
- **Spend**: New attempts: 25,835 input tokens (1,506 cached), 20,115 output tokens (incl. reasoning). **Known estimated cost this pass $0.006458912**. Cumulative (40 attempts): 52,746 input (6,438 cached), 42,819 output → **$0.013207476**. Reserved $4.00 vs actual ~$0.013 (reserved is not billed). Remaining cumulative allowance $16.00.

## Planner schema validity and execution (measured, not claimed)
- **Before alignment** (2026-12-04): 10 plan payloads parsed, 9 mapped to `[]` (examples: `A comparison of milestone timing`, `get milestone`/`get owners`/`get open task count`, `What changed`/`status change history`). Only `structured_current` carried questions.
- **After alignment retest**: **10/10 valid, canonical intents**. Observed intents:
  - 1: `comparison, project_status` (limit 2)
  - 2: `comparison, project_status`
  - 3: `project_status, owner_lookup, count` (limit 20)
  - 4: `project_status, owner_lookup, count`
  - 5: `history_change` (ops `structured_history+structured_current`)
  - 6: `approve_provenance`
  - 7: clarification (0 calls)
  - 8: `project_status, approve_provenance`
  - 9: `rejected_proposal`
  - 10: `why_delayed` (ops `structured_current,structured_history,fts_transcript`)
  - 11: abstained (0 calls)
  - 12: `why_delayed`
  All pass `AskPlan` (11 canonical values), operations allowlisted (`structured_current/history, fts_transcript`), `.strict()` rejects `workspace`/`sql`. Execution unions deterministic + model intents/ops; `vector_semantic` filtered.

## Assertion adoption vs fallback (separate from correctness)
Compared each retest answer to a fresh **deterministic isolated replay** on same `EvalRepo`/`ingestCorpus`/`askV2Question` with seeded `Who approved that change?` history:

- **Adopted (8 differ from fallback)**: 1,2,3,4,5,8,10,12. All adopted via filtered `validAssertions` (per-assertion `idsOk && verifyAssertion`), authoritative project/milestone augmentation, and `missingProjects`/`missingIntent` checks. Examples:
  - Case 1: deterministic 2 date claims → retest **8 claims** (2 dates + 6 owners: *Maya Chen, Maya Ruiz, Arjun Patel* ×2 projects). Dates cited milestone-only, augmented with project; count/task-only now passes via `taskProject`.
  - Case 2: deterministic 2 dates → retest 2 dates + **2 approvedChange** (`01004724…`/`710740f2…` `2026-11-01→2026-11-22`).
  - Case 3: deterministic 5 claims (date+count+3 owners) → retest **6 claims** (+ approvedChange `b23e7be8…`).
  - Case 5: deterministic `Go-live changed…` → retest **5 claims** (adds date + 3 owners).
  - Case 8: deterministic pending distinction → retest adds `Go-live changed…` plus date.
  - Cases 10/12: deterministic single `Blocked: …` → retest 4 claims (meeting statement + owner + date + blocked).
- **Fallback (4 same as deterministic)**: 6 (`approved by Sara Kim` deterministic only; model returned empty assertions, correctly kept), 7 clarification (`Acme Onboarding`/`Acme Payments Integration`), 9 abstained (`Initech Core` no rejected proposal), 11 CEO abstained. These cases **correctly** did not invent.

*Correct citations alone do not prove improved quality* — hence adoption reported separately above.

## Completeness, subjects/revisions/authority, ambiguity/abstention, names, readability
- **Requested-fact completeness**: All adopted cases cover requested intents per `ASSERTION_INTENTS` and per-project scope; `missingIntent` and `missingProjects` remain enforced. No requested family dropped. Extra families (e.g., owners on a comparison) were adopted because they verified, but are **beyond** the question.
- **Subjects/revisions/authority**: Every adopted assertion's `evidence` revision matches `collected` (1 for milestones/tasks/projects, 2 for approved changes). Change `b23e7be8…` revision 2 `approved`, `01004724…` `approved`, `710740f2…` `approved`, `8ddf0678…` `approved`. No foreign subjects, no pending-as-approved, no stale revision.
- **Ambiguity/abstention**: Case 7 `What is the status of Acme?` correctly clarifies (2 candidates, not `Billing Portal`); cases 9/11 correctly abstain. No hallucinated `Initech Core` rejection or CEO.
- **Owner/approver names**: Approver now **Sara Kim** (case 6) not `eval-person-08`; owners render as **Maya Chen / Maya Ruiz / Arjun Patel** (Acme), **Tom Alvarez / Sara Kim / Omar Haddad** (Globex), **Ava Rossi** (Initech) with task citations; `collected` values include names so lexical support passes.
- **Readability/extra facts**: Adopted answers are **more verbose** than deterministic fallbacks. Repetition observed: case 10 `Meeting statement: Blocked because vendor contract unsigned.` + `Blocked: vendor contract unsigned` (same blocker in two forms); case 12 similar duplication. Cases 1,2,5,8,10,12 add owners/dates/history beyond the narrow question (e.g., comparison adding all 6 owners). Final claims remain cited and verified, but are less focused. This is a **non-blocking answer-focus** issue, not a correctness violation.

## Small fix applied and offline replay
Revealed extra-fact issue above is an obvious prompt/rendering focus problem. Fixed **within Ask V2 scope** without new live calls:
- Prompt `apps/server/src/llm/meta.ts:answerV2` now instructs: *Only assert facts that directly answer the question; do not add unrelated extra facts, and do not duplicate the same blocked information in both statement and task forms.*
- Renderer `apps/server/src/ask/v2/pipeline.ts:752` narrows `validAssertions` to **requested intent families** (`ASSERTION_INTENTS` ∩ `requestedIntents`) when at least one such assertion exists, preserving fallback. This drops irrelevant owner/history additions while keeping all requested facts. Example: retest case 1 owners would be filtered (requested `comparison, project_status` only), blockers would keep one form.

Verification of fix:
- `pnpm --filter @office/shared typecheck` / `server typecheck` pass, both lints pass.
- Focused `src/ask/v2/live-alignment.test.ts` 11 passed, `assertion-output` 8 passed, `pipeline` 11 passed (the `publish fences tokens…` timeout is a known 2-core flake, passes in full suite).
- Offline replay `pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/live-alignment-review.ts` still **dev 56/80, held-out 28/40**, citation integrity 120/120; diagnostic name→ID substitution recovers 14/6 (entire difference). No corpus/scorer change.

## Frozen corpus/scorer (unchanged)
- `buildCorpus`/`EVAL_SCORER_VERSION` untouched. Current raw V2 scores: **dev 56/80 supported, held-out 28/40**, vs old 70/80 & 34/40 before name rendering. The difference is fully explained by person-name rendering (names replace `eval-person-*` IDs in answers, while labels expect IDs). Do not claim old numbers are current.

## Artifacts and how to verify
- **Exact synthetic responses & traces**: `docs/benchmarks/v2/meta-live-retest-results.json` (12 records, `trace` per case, `providerCalls`/`ms`).
- **Ledger**: `docs/benchmarks/v2/meta-live-ledger.json` (40 attempts, $20 authorized, $4 reserved, $16 remaining, per-attempt usage/bytes/ms).
- **Replay diagnostics**: `pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/live-alignment-review.ts` (offline, no model calls) and `temp-compare.mjs` logic for deterministic vs retest.
- **Focused checks**: `pnpm --filter @office/server test -- src/ask/v2/live-alignment.test.ts src/ask/v2/assertion-output.test.ts src/ask/v2/pipeline.test.ts`

## Limitations and next recommendation
- No further live tuning rounds were performed (single bounded retest as requested). Extra-fact focus fix was not live-tested; its effect should be measured in the next bounded retest with the same 12 questions plus genuinely new paraphrases, scoring adoption/completeness/correctness/latency separately and inspecting readability (extra-fact rate, duplication).
- If the next live run still shows extra families, consider a **consolidated** follow-up: keep intent-family filtering in renderer plus a slightly stronger prompt example (e.g., comparison → only milestone dates), rather than a list of micro-fixes. Do not rewrite scorer, shared contracts, or infrastructure.
- Phase 2 remains partial; Phase 3 not started.

## Commit
- Branch `codex/v2-0a-baseline`, new commit `PHASE_2-LIVE-RETEST` (runner `meta-live-retest.ts`, results `meta-live-retest-results.json`, ledger, prompt/renderer focus fix, this report, `START_HERE.md` checkpoint). Only task files, no push/merge/deploy.

## How to reproduce retest (no new spend required)
```powershell
# offline replay only (uses saved JSON, no model)
pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/live-alignment-review.ts
# live retest would reuse ledger and requires env:
node --env-file=.env.local ./apps/server/node_modules/tsx/dist/cli.mjs docs/benchmarks/v2/meta-live-retest.ts
```
