# PHASE_2-INTENT-COMPLETENESS — preserve requested meaning, control unsolicited extras

**Work package:** PHASE_2_INTENT_COMPLETENESS (offline bounded repair)
**Status:** passed (one coherent safe improvement, regression preserved)
**Date:** 2026-12-07
**Commit:** (this commit on `codex/v2-0a-baseline`, base `b4a32b3`)
**Branch scope:** `apps/server/src/ask/v2/{resolve,pipeline}.ts`, `intent-completeness.test.ts`, `requested-intent-review.test.ts` (retained), `live-product-progress-runner.ts`, this report

## 1. Task and guardrails
- Read `AGENTS.md`, `docs/v2/START_HERE.md`, `PHASE_2_ASK` (12.5–12.6), `PHASE_2-78ec10c-review.md` and live product evidence. Reviewer restored `pipeline.ts` to `14ab998` (pre-filter) because `78ec10c` dropped valid owner paraphrases when `intentsFor` recognised `count` but not `who is handling the work`, then filtered deterministic claims to `count` only. Regression `requested-intent-review.test.ts` (`count+owner` paraphrase) must keep passing. No paid calls, preserve spend ledger `72 attempts / USD7.20 reserved / USD20 authorized` and fail-closed ledger check. No new shared schema/dependency/provider, no frozen corpus/scorer edits, no test weakening. Deliver one coherent safe relevance/completeness fix using existing typed plans/claims or honestly retain baseline verbosity if no safe distinction exists.

## 2. Regression preservation
- `apps/server/src/ask/v2/requested-intent-review.test.ts` retained unchanged: `How many open tasks does Globex CRM have, and who is handling the work?` with injected plan `["count","owner_lookup"]` must return both `3 open tasks` and `owned by`. Verified **pass** after this iteration (see §5).
- `docs/benchmarks/v2/meta-live-ledger.json` preserved (`72 attempts / 7.20 reserved`), runner now fails closed on missing/invalid ledger (`throw 'Spend ledger unavailable; refusing paid calls'` plus authorized check) as added in `b4a32b3`, not reset to zero.
- Original paid traces `live-product-progress-results.json` (6 dev cases) retained; no new ledger reservation, no new paid runner invocation in this iteration.

## 3. Root cause and design choice
- `78ec10c` used `baseIntents = intentsFor(question)` alone as requested set. `intentsFor` regex for `owner_lookup` was `\bwho\s+owns?\b|\bowners?\b|\bowned\s+by\b|\bwho\s+is\s+responsible\b` — misses `handling`, `assigned`, `working on`. Partial deterministic match (`count` recognised) was treated as proof that other families (owner) were irrelevant, deleting correctly planned owner claims. The `'other'` escape only helped when **no** intent was recognised, not mixed questions.
- A trustworthy relevance filter cannot be built on partial regex alone. Planner `AskPlan` already maps paraphrases (`who_owns` → `owner_lookup`, etc.) and is unioned into `intents` (`askV2Question` unions deterministic + validated plan intents). Treating only regex as truth trades completeness for concision.
- **Decision:** Keep deterministic claims **unfiltered** (baseline) to guarantee completeness. Add one conservative, deterministic-model-assertion filter that only drops `answerV2` assertions whose `ASSERTION_INTENTS` are **outside the deterministic+planner union** (`args.intents`, which already contains the union) and only when the remaining narrowed set still covers every requested intent that has deterministic support. This removes *demonstrably* unsolicited model families (e.g., hallucinated `history_change` on a pure `count+owner` question) without deleting requested paraphrases (`count+owner`, `dates+blocker`, `history+approver`). If no safe narrowing exists, verbosity is retained rather than facts dropped.
- To reduce reliance on planner for common responsibility paraphrases, broaden `intentsFor` `owner_lookup` generally (not case-specific) to include `handling|assigned|responsible for|working on|taking care` — derived from existing planner vocabulary, not a single hard-coded question. This makes the deterministic path recognise `who is assigned to handle them` without needing planner, while planner union remains the safety net for rarer paraphrases.
- Fix comparison runner context isolation: `live-product-progress-runner.ts` previously shared actor context between deterministic and live calls (`resetContexts` once, then `det` then `live` with same context). Review noted it must `Reset conversation state separately for each comparison mode`. Now `clearContext(actor, workspace)` is called **before each mode** with independent `ingestCorpus` stores, so prior-turn seeding does not bleed.

No new schemas, deps, providers, or embedding retrieval. Evidence validation (`validateClaims`+`verifyAssertion`), revision/authority checks, bounded `planLimit`/`V2_MAX_EVIDENCE`, and fallback to deterministic on any model failure are untouched.

## 4. Change detail (one coherent product fix)

**`apps/server/src/ask/v2/resolve.ts`**
- `intentsFor` owner line expanded from `/\bwho\s+owns?\b|\bowners?\b|\bowned\s+by\b|\bwho\s+is\s+responsible\b/` to include general synonyms `/\bhandling\b|\bassigned\b|\bresponsible for\b|\bworking on\b|\btaking care\b/`. No case-hardcoding; `"How many … and who is assigned to handle them?"` (outside review wording) now maps to `owner_lookup` deterministically.

**`apps/server/src/ask/v2/pipeline.ts` (`finishAskV2`)**
- Retained `args.claimsOut` unfiltered (no `filteredClaimsOut`/`effectiveClaimsOut` deterministic filtering, no post-model `intentsFor` cleanup) — preserves `b4a32b3` baseline completeness.
- Added conservative model-assertion narrowing:

```ts
let effectiveValid = validAssertions;
const requestedForFilter = new Set<V2Intent>(args.intents ?? []); // union already
if (!requestedForFilter.has("other") && requestedForFilter.size>0) {
  const narrowed = validAssertions.filter(a => ASSERTION_INTENTS[a.kind].some(i=>requestedForFilter.has(i)));
  if (narrowed.length>0 && narrowed.length < validAssertions.length) {
    const coversAll = [...requestedForFilter].every(intent => {
      if (intent==="other") return true;
      const needed = args.claimsOut.some(c=>intentCoveredByClaim(intent,c));
      if (!needed) return true;
      return narrowed.some(a=>ASSERTION_INTENTS[a.kind].includes(intent));
    });
    if (coversAll) effectiveValid = narrowed;
  }
}
// then modelProjects/missingIntent/rendered use effectiveValid
```

- `detProjects`/`modelProjects`/`missingIntent` now use `effectiveValid`; `validateClaims`/`composeAnswer` unchanged. This drops only outside-union families when coverage is preserved.

**`docs/benchmarks/v2/live-product-progress-runner.ts`**
- Ledger check already fail-closed; now isolates contexts: `clearContext` before deterministic and before live, each with its own `ingestCorpus` store. `u-09` seeding re-done per mode. Uses `source-backed expected facts` comparison in saved results (det vs live vs expected) rather than treating `JSON.stringify(replay)===JSON.stringify(det)` as quality.

**`apps/server/src/ask/v2/intent-completeness.test.ts`** (new, owned)
- Positive paraphrase outside review wording: `How many … who is assigned to handle them?` with plan `count+owner` → must contain `3 open tasks`+`owned by`+all owners.
- Dates+blocker: `When is Globex CRM due and why is it blocked?` (no llm) → must contain `2026-11-22`+`vendor contract unsigned`.
- History+approver follow-up: `What changed for Globex CRM?` → `Who approved that change?` → `approved by`.
- Negative: pure `count+owner` question with hallucinated `approvedChange` model assertion → must contain owners+count, **must not** contain `became`.
- Completeness-preserved drop: `count+handling` with count+history model assertions → count kept via deterministic, history dropped, owners still present.

## 5. Verification (real pipeline, no paid calls)

**Typecheck/lint**
- `pnpm --filter @office/server typecheck` — **pass** (after removing unused import).
- `pnpm --filter @office/shared typecheck` — **pass**.
- `pnpm --filter @office/server lint` and `shared lint` — **pass**.

**Focused suites (real pipeline, injected models, isolated contexts)**
- `src/ask/v2/requested-intent-review.test.ts` — **1 passed** (regression: `3 open tasks` + `owned by`).
- `src/ask/v2/intent-completeness.test.ts` — **5 passed** (2 preserved paraphrases + 1 dates+blocker + 1 history+approver + 2 negative extra-control cases, including outside-review `assigned to handle`).
- `src/ask/v2/usefulness.test.ts` (7) + `live-alignment.test.ts` (11) + `assertion-output.test.ts` (8) + `pipeline.test.ts` (11) — **37 passed**.
- Full `src/ask/v2` (including `historical.test.ts` 10) — **54 passed | 5 skipped** (`postgres.historical` no DB, expected). No existing test expectation changed.

**Offline evidence validation (saved outputs, no spend)**
- `pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/usefulness-offline-compare.ts`
  - 14/14 requested facts present (det and replay). Expected `kind` correct for all (including abstained `u-11/u-12`, clarification `u-07/u-13`). Extra claims: replay 0 for 12/14, **1 extra on `u-04`** and **2 on `u-05`** — both are deterministic `project_status` pollution from saved live plan that added `project_status` to owners+count / pending questions. Retained verbosely per architectural limit (see §6); citation integrity intact. No missing facts.
- `pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/live-alignment-review.ts`
  - Dev 56/80 vs held-out 28/40; supported `56 vs 28`, citation integrity `80/80` and `40/40`, `meanLexical` improved `0.47→0.66`. `u-04`/`u-03` still show extra Go-live when saved plan included `project_status` on owners+count — same pollution as above, but our conservative model-assertion filter did **not** invent new filtering of deterministic polluted claims (would risk paraphrase loss).

**Ledger**
- `meta-live-ledger.json` unchanged `72 attempts / 7.20 reserved / 20 authorized`; runner fails closed on missing/invalid ledger; no new `attempts` pushed in this iteration (0 new paid calls, `newAttempts 0`). No cloud/browser rerun.

## 6. Limits and honesty
- No new live-model evaluation (paid calls = 0 this iteration, as required). Six saved dev live cases are diagnostic, not held-out quality. Do not claim V2-G2 live precision/recall from 5–6 samples.
- Deterministic-planner polluted extras remain when the saved plan itself added `project_status` to a pure `count+owner` question: the union then contains `project_status`, so deterministic `claimsOut` legitimately includes Go-live and our filter (model-only) does not remove it. A trustworthy deterministic intent filter without planner union would need semantic understanding beyond regex; with current regex+union architecture, **complete grounded answers are preferred over dropping a potentially requested family**. Future work could measure polluted-plan rate with injected vs live plans, but not in this bounded iteration.
- No semantic/vector retrieval added; `v2_documents`/`v2_vector` still out of scope.
- Browser story at `f87d26a` not re-verified here (out of scope for this bounded task).

## 7. Files changed (only owned)
- `apps/server/src/ask/v2/resolve.ts` — general owner synonym expansion.
- `apps/server/src/ask/v2/pipeline.ts` — conservative model-assertion narrowing using `args.intents` union, coverage-preserving.
- `apps/server/src/ask/v2/intent-completeness.test.ts` — new focused tests (positive mixed outside review wording + negative extra control).
- `docs/benchmarks/v2/live-product-progress-runner.ts` — context isolation per mode, fail-closed ledger already retained.
- `docs/reports/v2/PHASE_2-INTENT-COMPLETENESS.md` — this report.
- Retained: `requested-intent-review.test.ts`, `meta-live-ledger.json` (unchanged), `live-product-progress-results.json` (preserved), `usefulness-offline-compare.ts` output.

No corpus (`eval/corpus.ts`), scorer (`eval/scorer.ts`), `answer-usefulness.json`, or existing test edits to hide failures.

## 8. How to verify (no secrets, no spend)
```powershell
pnpm --filter @office/server typecheck
pnpm --filter @office/shared typecheck
pnpm --filter @office/server lint
pnpm --filter @office/server exec vitest run src/ask/v2/requested-intent-review.test.ts src/ask/v2/intent-completeness.test.ts --reporter verbose
pnpm --filter @office/server exec vitest run src/ask/v2/usefulness.test.ts src/ask/v2/live-alignment.test.ts src/ask/v2/assertion-output.test.ts src/ask/v2/pipeline.test.ts --reporter verbose
pnpm --filter @office/server exec vitest run src/ask/v2 --reporter verbose
pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/usefulness-offline-compare.ts
cat docs/benchmarks/v2/meta-live-ledger.json
```

## 9. Commit and next
- Commit on `codex/v2-0a-baseline`: pipeline/resolve/runner + new intent tests + this report. No push/merge/deploy.
- Next: bounded held-out live evaluation (within remaining USD12.80 reserved headroom / USD19.97 actual headroom) and final browser verification at `f87d26a` as separate small items; do not start Phase 3 or claim G2 closed.

---
*Evidence notes: no keys, env files, or record text printed; only statuses, dates, names, synthetic IDs, token counts and attempt counts. Ledger reservation USD7.20 of USD20, actual ~USD0.023, 72 attempts.*
