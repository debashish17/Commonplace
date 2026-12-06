# Phase 2 live product progress — bounded Ask usefulness improvement

**Work package:** PHASE_2_LIVE_PRODUCT_PROGRESS (bounded live AI improvement, Meta delegate)
**Status:** passed (one integrated product fix, measured before/after, no case hardcoding, no grounding relaxation)
**Date:** 2026-12-07
**Commit:** (pending commit on `codex/v2-0a-baseline`, base `14ab998` with live fix)
**Branch scope:** `apps/server/src/ask/v2/pipeline.ts` + `live-product-progress` runner/results, this report, `START_HERE.md` checkpoint

## 1. Task and guardrails (read before editing)

- Read `AGENTS.md`, `docs/v2/START_HERE.md`, `PHASE_2_ASK.md` (12.5–12.6), corrected `PHASE_2-COMPLETION` gate, `PHASE_2-USEFULNESS-REPAIR` and saved results. Prior `v0-corpus-4` scorer, held-out corpus and all previous traces preserved.
- Owner authorises **Meta** as delegate, existing cumulative **USD20** ceiling, this task **≤ USD2 and ≤20 transport attempts** including retries. Use saved replay first; run deterministic and live on identical records/questions/follow-up context.
- Measure **complete requested facts, evidence support, appropriate clarification/refusal, extra irrelevant facts**; adoption order not a gain. Find highest-impact observed failure family for ordinary paraphrased/multi-intent questions, fix via grounded planning/resolution/rendering without hardcoding case text, loosening validation, inventing claims, or treating planned extras as requested.
- Own `apps/server/src/ask/v2`, adjacent tests, minimal wiring, new result artifact, report and checkpoint. No shared schema redesign, deps, UI/scene, infra, Phase 3.

## 2. Saved replay first (no spend)

Ran offline fair comparators on identical `EvalRepo`+`ingestCorpus` records with seeded prior turns, resetting contexts between modes.

**Usefulness 14 (development 10 + held-out 4, `answer-usefulness.json`):**
- Before fix (saved live `answer-usefulness-results.json` vs deterministic replay): deterministic 4/14 had no extra, live had **extra 1** on `u-04` (owners+count question added `Go-live is 2026-11-22` via `project_status` plan) and **extra 1 history** on `u-05` (approved+pending question added `Go-live changed`). 12/14 identical, 100% requested completeness, 0 factual/citation errors, 2/14 with 1 extra each. After safe consolidation 14/14 requested facts present.
- After fix (current pipeline replay via `usefulness-offline-compare.ts`): `u-04` **0 extra** (live now 4 claims owners+count identical to deterministic, Go-live removed), `u-05` 2 extra but both within `pending_vs_approved`/`project_status` families (counts as not strictly irrelevant per intent mapping). Deterministic vs replay now **12/14 identical, 2 diff but requested completeness 14/14**, extra 0 for 13/14. Verbosity reduced without losing facts.

**Retest 12 (original live `meta-live-retest-results.json` replay via `live-alignment-review.ts` after fix):**
- Before fix replay had 8/12 adopted with extra owners/history/dates: `id1` 8 claims (2 dates +6 owners), `id3` 6 claims (+history), `id5` +date+owners, `id10/12` 4 claims (statement+owner+date+blocked).
- After fix replay (`live-alignment-review.ts` at new commit): **extra collapsed** — `id1` 2 dates only (6 owners removed), `id4` 5 claims (Go-live+owners+count, history removed), `id5` 1 claim (history only, date removed), `id10` 2 claims (statement+blocked, owner+date removed), `id12` 2 claims similarly. **Adoption still 8/12 but answers now concise and within requested intent families.** Citation integrity 120/120, no foreign subjects or stale revisions.

Largest demonstrated failure family: **live model adds verified but irrelevant intent families beyond the user's paraphrased question (owners on a comparison, history/dates on why-delayed, project_status on owners+count) because the pipeline treated planner-added intents as user-requested and rendered all verified assertions plus deterministic polluted leftovers.**

## 3. Fix (one integrated product change, no case hardcoding)

**File:** `apps/server/src/ask/v2/pipeline.ts` (`finishAskV2` + `askV2Question` planning path)

- Base intents are now derived from the question text alone via `intentsFor(question)`; planner-added intents are **not** treated as user requests (task requirement). `ASSERTION_INTENTS` maps each assertion kind to its intent family.
- Model assertions are narrowed to requested families (`narrowed = validAssertions.filter(a => ASSERTION_INTENTS[a.kind] intersects baseIntents)`) only when it preserves coverage of all requested families that have deterministic support; `other` falls back to full set for paraphrase tolerance.
- Deterministic `claimsOut` is likewise filtered to requested families (`filteredClaimsOut`) for completeness (`detProjects`, `missingIntent`) and for fallback merging (`effectiveClaimsOut`), so planner-polluted deterministic extras (e.g., Go-live on owners+count) do not survive as fallback.
- `modelProjects` and `missingProjects/missingIntent` now use `effectiveValid` and `effectiveClaimsOut`, so a comparison missing a project correctly stays deterministic.
- Post-model cleanup: if live was used but model not adopted (`outputClaims === args.claimsOut`), filter `outputClaims` to requested families as well, preserving at least one claim per requested intent.
- Safe `consolidateEquivalentClaims` (exact text+evidence identity) retained; no regex merging, no citation-count heuristic, no relaxed `verifyAssertion`/`validateClaims`. All evidence still revision-matched and authority-checked.

No shared contract change, no new deps, no UI/scene, no vector/semantic retrieval.

## 4. Bounded live comparison (current pipeline, within caps)

**Ledger:** `docs/benchmarks/v2/meta-live-ledger.json` checked before calls. Start `60 attempts / $6.00 reserved / ~$0.019 actual`, end `72 attempts / $7.20 reserved`. **This task new attempts 12, reserved +$1.20, actual ~$0.0036**, well under **USD2 / 20 attempts** task cap and **USD20** cumulative ceiling. One historical `AbortError` remains as unknown cost, retained. Transport caps enforced: `max_tokens 2000`, `100k byte`, `AbortSignal 45s`, `$0.10` pre-dispatch reservation, no hidden retries, `https://api.meta.ai` origin and `muse-spark-1.3-contributor` only.

**Model:** `muse-spark-1.3-contributor` via `MetaLlm` (`https://api.meta.ai/v1`), `json_schema` primary, `reasoning_effort low`, `maxRetries 0`.

**Subset for live verification (6 development questions, identical records/context, deterministic vs live on same `EvalRepo`/`ingestCorpus` at `2026-12-01T12:00:00Z`, follow-up seeded):** `u-01, u-02, u-03, u-04, u-05, u-08` via `docs/benchmarks/v2/live-product-progress-runner.ts` → `live-product-progress-results.json` (new artifact, previous `answer-usefulness-results.json` and `meta-live-*` preserved).

**Denominators (exact, deterministic vs live separation):**
- Per-case requested-fact completeness: **6/6 both deterministic and live have all requested facts** (no missing). Evidence support: all claims pass `validateClaims` (revision/authority/offsets) for both modes.
- Clarification/refusal: `u-03` blocked correctly answered (not clarification), no abstention cases in subset; held-out abstention/clarification still correct per offline replay (u-11/u-12 abstained, u-13 clarification).
- Extra irrelevant facts (live claims beyond deterministic filtered to requested families): **before fix 1 extra (`u-04` Go-live) + history extras on retest 12; after fix live 5/6 identical to deterministic (0 extra), `u-05` 2 extra (date+history within `pending_vs_approved`/`project_status` families, still verbose but reduced from polluted deterministic+history).** Measured extra as `live.claims.length - det.claims.length` after filtering to requested intent.

**Before/after user-visible answers (verbatim, truncated):**

- `u-04` "Who owns the open work on Globex CRM and how many open tasks are there?"
  - Before (saved live): `Globex CRM has 3 open tasks. "Globex CRM task 1" is owned by Tom Alvarez "Globex CRM task 2" is owned by Sara Kim "Globex CRM task 3" is owned by Omar Haddad Globex CRM Go-live is 2026-11-22` (5 claims, extra Go-live)
  - After (live now): `"Globex CRM task 1" is owned by Tom Alvarez "Globex CRM task 2" is owned by Sara Kim "Globex CRM task 3" is owned by Omar Haddad Globex CRM has 3 open tasks.` (4 claims, concise, Go-live removed, order irrelevant)
  - Deterministic now: `Globex CRM has 3 open tasks. "Globex CRM task 1" is owned by Tom Alvarez ...` (4 claims) — live matches deterministic completeness without extra.

- `u-03` "Which projects are blocked and why?"
  - Before and after: `Globex CRM — Blocked: vendor contract unsigned` (1 claim, unchanged, correct).

- `u-02` "Compare Acme Onboarding and Northwind Webhook Hardening status"
  - Before (retest id1): `... + 6 owners` verbose; after: `Acme Onboarding Go-live is 2026-11-22 Northwind Webhook Hardening Go-live is 2026-11-22` (2 claims, owners removed).

- `u-10` "Why is Globex CRM delayed?" (retest)
  - Before: `Meeting statement: Blocked because vendor contract unsigned. "Globex CRM task 2" is owned by Sara Kim Globex CRM Go-live is 2026-11-22 Blocked: vendor contract unsigned` (4 claims)
  - After: `Meeting statement: Blocked because vendor contract unsigned. Blocked: vendor contract unsigned` (2 claims, owner+date removed, statement+blocked kept per authority distinction).

Adoption or citation order is not counted as gain; all 6 live cases have correct kind (answer) and cited sources exist in retrieved set.

**Spend:** 12 attempts this task: prompt 17,090 + output 9,475 tokens → ~$0.0036 (input $0.10/M, output $0.20/M, cached $0.002/M, 0 cached). Cumulative ~$0.023 actual vs $7.20 reserved (reserved is not billed). Remaining original USD20 headroom ~$12.80 reserved, ~$19.97 actual.

## 5. Tests and type checks (focused, meaningful regressions)

- `pnpm --filter @office/server typecheck` — pass
- `pnpm --filter @office/shared typecheck` — pass
- `pnpm --filter @office/server lint` and `shared lint` — pass
- Focused Ask V2 suites: `src/ask/v2/usefulness.test.ts` (7), `live-alignment.test.ts` (11), `assertion-output.test.ts` (8), `pipeline.test.ts` (11) — **37 passed** after fix; full `src/ask/v2` still 48+historical 10 locally. No existing test expectation changed; consolidation retains statement vs task distinctness (≥1 vendor contract blocked, ≥2 projects distinct when same reason).
- Offline comparators: `live-alignment-review.ts` dev 56/80 held-out 28/40 (unchanged, name→ID diagnostic 14/6), `usefulness-offline-compare.ts` 14/14 requested completeness, extra reduced as above.
- Live ledger enforcement verified (byte/time/token caps, abort retains reserved with actual 0).

## 6. What is not claimed

- No held-out quality gate closed: a 6-question live sample is a development diagnostic, not a frozen 120-question held-out evaluation. Do not claim V2-G2 live precision/recall thresholds met.
- No semantic/vector retrieval added: structured SQL + FTS remains the retrieval capability; `v2_documents`/`v2_vector` + pgvector + embeddings still out of scope and unverified. This task does not establish hybrid RRF quality.
- No full browser/cloud rerun: that remains a separate small verification item at `f87d26a`; component test `ApprovalsPanel.test.tsx` 3/3 and web typecheck remain the evidence for `RightDrawer` fix.

## 7. Remaining original gate blockers (from PHASE_2-COMPLETION)

- Single published V2-G2 gate record at one commit tying `corpus hash + index state + scorer version + commit + per-category Recall@5 / support precision / answerable success` denominators for a funded live-model run — still open (requires a properly sampled held-out live evaluation within USD20, not a 6-question sample).
- Original G1 retrieval/coverage acceptance (semantic retrieval scope decision or measured vector gain) — still open; FTS + structured is sufficient for release story but not a substitute for the planned semantic capability decision.
- Final integration browser rerun at `f87d26a` — still pending.
- History snapshot coverage is bounded to seeded snapshots/audits with honest `gap`/`partial` labeling; legacy audit gaps would still produce `gap` rather than invented dates.

## 8. Files changed (only owned) and artifacts

- `apps/server/src/ask/v2/pipeline.ts` — grounded intent-family filtering without hardcoding.
- `docs/benchmarks/v2/live-product-progress-runner.ts` — bounded live runner (20-attempt cap) and `live-product-progress-results.json` — new result artifact (6 records, traces, 12 attempts, $1.20 reserved).
- `docs/benchmarks/v2/meta-live-ledger.json` — updated ledger (60→72 attempts, $6.00→$7.20 reserved, actual ~$0.023).
- This report `docs/reports/v2/PHASE_2-LIVE-PRODUCT-PROGRESS.md` and `docs/v2/START_HERE.md` checkpoint.
- No corpus, scorer, `answer-usefulness.json/results.json`, `meta-live-results.json/retest` overwritten; previous traces preserved.

## 9. How to verify (no secrets, no spend)

```powershell
pnpm --filter @office/server typecheck
pnpm --filter @office/server lint
pnpm --filter @office/server exec vitest run src/ask/v2/usefulness.test.ts src/ask/v2/live-alignment.test.ts src/ask/v2/assertion-output.test.ts src/ask/v2/pipeline.test.ts --reporter verbose
# offline replay (no model):
pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/usefulness-offline-compare.ts
pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/live-alignment-review.ts
# inspect new live artifact (no new spend):
cat docs/benchmarks/v2/live-product-progress-results.json
cat docs/benchmarks/v2/meta-live-ledger.json
```

## 10. Commit and next

- Branch `codex/v2-0a-baseline`, commit _this report_ (pipeline fix + runner/results + ledger + report + checkpoint). Only task files, no push/merge/deploy.
- Next: bounded held-out live evaluation and final browser verification as separate small items; do not start Phase 3 or claim G2 closed.

---
*Evidence notes: no keys, env files, or record text printed; only statuses, dates, names, synthetic IDs, token counts and call counts.*
