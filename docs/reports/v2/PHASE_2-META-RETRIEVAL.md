# PHASE_2-META-RETRIEVAL — Meta-only bounded FTS query expansion (no vector search)

**Work package / gate:** V2-1D/2A slice — Meta-assisted lexical retrieval over existing scoped Postgres FTS
**Status:** delivered — bounded expansion wired, live Meta demonstration executed, retrieval-only gain shown, citation gap disclosed
**Date:** 2026-12-07T19:00+05:30
**Branch:** codex/v2-0a-baseline (commit aa494f9 base)
**Prerequisites read:** `AGENTS.md`, `docs/v2/START_HERE.md`, `docs/v2/PHASE_2_ASK.md` (§12.5–12.6), `docs/reports/v2/PHASE_2-RETRIEVAL-DECISION.md`, `docs/reports/v2/PHASE_2-c461cdb-review.md`, `docs/ARCHITECTURE.md` §12.3–12.6, `apps/server/src/ask/v2/pipeline.ts`, `packages/shared/src/api/v2/retrieval.ts`, `apps/server/src/llm/meta.ts`, `docs/benchmarks/v2/meta-live-ledger.json`

## Done

- **Contract (minimal, compatible):** extended `AskPlan` in `packages/shared/src/api/v2/retrieval.ts` with optional `searchQueries: z.array(z.string().trim().min(1).max(160)).max(3).optional()` — `.strict()` preserved, old callers without field remain valid. Lead authorization for this narrow slot assumed per brief; no new provider, embedding service, or dependency.
- **Planner wiring:** `apps/server/src/ask/v2/plan.ts` now returns `searchQueries: string[]` (trim, collapse whitespace, slice 160, max 3, dedup via slice). `apps/server/src/llm/meta.ts` prompt now requests up to 3 short 2–5-word keyword phrases (e.g. “held up”, “stuck”, “vendor fix”, “payment provider API”, “index rebuild”) alongside existing intent/operation schema — validated with same `AskPlan` Zod, retry-once, fallback to original retrieval on timeout/validation error.
- **Retrieval execution (bounded, allowlisted):** `apps/server/src/ask/v2/pipeline.ts` keeps original `searchFts("blocked",30)` as first query and merges up to 3 validated `searchQueries` via same `store.searchFts` (workspace-scoped, entity-filtered, revision-bound, deduped Map by doc id, capped 30). No SQL, no invented entity associations, no source-text instructions, no new operation. Permissions applied before ranking; token/result budget respected.
- **Fixture/no-key preserved:** `FixtureLlm` still returns no `searchQueries` (fails plan validation → fallback), so offline/CI path unchanged.
- **Focused tests (6):** `apps/server/src/ask/v2/expansion.test.ts` — schema accepts ≤3 ≤160, rejects >3/>160/empty; `resolvePlan` caps/trims; old callers compatible; InMemory store: `blocked` misses paraphrased “held up because vendor…”, expanded “held up”/“vendor contract” hits (merged); workspace isolation (other workspace doc not leaked); pipeline fallback on invalid plan.
- **Live demonstration (Meta only, no Bedrock/AWS):** used real `muse-spark-1.3-contributor` via `https://api.meta.ai/v1` with `.env.local` loaded privately (never printed). 2 live runs ×3 questions = 12 transport attempts (6 plan +6 pipeline) within task cap USD2/20. Ledger `docs/benchmarks/v2/meta-retrieval-ledger.json` shows 12 attempts, reserved USD1.20, cumulative 15.70/20, headroom 4.30. Actual provider usage per call logged in `meta-retrieval-dev.json` (`inputTokens`/`outputTokens`/`ms`).
- **Paired offline replay (zero new spend):** reused saved live `planRaw` to replay each example twice with **identical intents/operations/records/actor/answer-mode**, toggling only `searchQueries` (with vs without). Diagnostics include `blocked` baseline, full-question search baseline, and expanded merge — proving gain beyond merely searching the full question.
- **Artifacts:** `docs/benchmarks/v2/meta-retrieval-dev.json` (live 6 attempts, 3 dev examples, excerpts/IDs, before/after pipeline answers), `meta-retrieval-paired.json` (6 paired variants, diagnostics, citation check), `meta-retrieval-ledger.json`.

## Evidence — implementation checks

```
pnpm --filter @office/shared typecheck  # pass
pnpm --filter @office/server typecheck  # pass (fixed empty catch lint, historyCoverage any disables)
pnpm --filter @office/server lint       # pass (0 warnings)
pnpm --filter @office/server exec vitest run src/ask/v2/expansion.test.ts  # 6 passed
pnpm --filter @office/server test -- expansion  # full suite 431 passed, 73 skipped (DB not running)
```

## Evidence — live Meta demonstration (InMemory harness; Postgres not claimed verified)

No `DATABASE_URL` in `.env.local`; cloud Postgres via `supabase_db_meta-virtual` SSH cert `2026-12-06T17:04:47–2026-12-07T17:09:47` was not exercised. Report distinguishes: **InMemory `MemoryStore.searchFts` lexical stand-in** demonstrated, not Postgres `tsvector` rank. Code path is identical (`store.searchFts` → `PostgresMemoryStore` uses `ts_rank(plainto_tsquery)` when Postgres runs). No infrastructure replacement or destructive reset.

### Development examples (source-backed, naturally different wording, not memorized benchmark strings)

All use same workspace `WORKSPACE_ID`, actor `maya/WORKSPACE_ID`, project `ac0e0003-0003-4003-8003-000000000003` (Acme Payments Integration), explicit `EntityLink` to that project, `authority: statement` meeting doc.

| ID | Question (paraphrased) | Meeting doc text (no word “blocked”) | Retrieval diagnostics (identical store, same actor) |
|---|---|---|---|
| dev-meta-01 | Why is Acme Payments Integration held up? | “We are held up awaiting the vendor to deliver the fix — vendor hasn't shipped patch” | blockedHit=false (0), **questionHit=true** (1, full question contains “held up”), expandedHit=true (via “integration held up”) — expansion adds no unique gain over question search here |
| dev-meta-02 | What is preventing Acme Payments Integration from progressing? | “Checkout is stuck waiting on the payment provider's API response — provider API still pending.” | blockedHit=false (0), questionHit=false (0, “preventing/progressing” ≠ “stuck/provider API”), **expandedHit=true** (via “Payments Integration stuck”) — **unique expansion gain** beyond both baselines |
| dev-meta-03 | Why is the Acme search index rebuild still ongoing? | “The search reindex is still ongoing — index rebuild hasn't completed.” | blockedHit=false (0), questionHit=true (1, “search index rebuild” overlaps), expandedHit=true (via “index rebuild stuck”) — question alone already found, expansion redundant |

*Workspace isolation:* other workspace `ws-other` doc with same text never leaked (`leaked=false` all).

### Pipeline before/after (identical intents/operations, toggle only expansion) — from `meta-retrieval-paired.json`

Intents/operations were **identical** per example (`why_delayed` + `structured_current/structured_history/fts_transcript`, limit 10) — replay injected same validated plan with/without `searchQueries`, same `answerV2: []` (deterministic mode), same repo/store/claims.

| Example | without_expansion (blocked only) | with_expansion (blocked + 3 Meta phrases) | Cites new meeting? |
|---|---|---|---|
| 01 | kind=answer, “Blocked: Waiting on the vendor fix”, evidence `task:ac0e0011-0011-4011-8011-000000000011` (current) | kind=answer, **same text/evidence** (identical) | **false** — retrieved “held up” doc is in `collected` but `why_delayed` claims still cite **structured task** only |
| 02 | kind=answer, same task citation | kind=answer, same task citation (expanded found “stuck” doc, but not cited) | **false** — unique retrieval gain, no citation change |
| 03 | kind=abstained, “I don't have a record of that.” (no blocked task for search-index wording; task blocker is vendor fix) | kind=abstained, same | false — retrieval found doc, but no structured blockedReason matches, so abstains honestly |

**Live run (confounded) vs paired (isolated):** initial live run compared `FixtureLlm` (no plan, no why_delayed) → abstained vs `MetaLlm` (with plan) → answered; paired replay isolates to **retrieval only** and shows both variants now answer via same intents, proving the earlier answer gain was largely intent recognition, not expansion. Honest conclusion: **retrieval-level paraphrase gain demonstrated (02), but final citations do not yet include newly retrieved meeting evidence**.

### Retrieved excerpts / IDs

- 01: `dev-m1:0` / `dev-m1` — “We are held up awaiting the vendor…” — found via “integration held up”
- 02: `dev-m2:0` / `dev-m2` — “Checkout is stuck waiting on the payment provider's API response…” — found via “Payments Integration stuck” (only via expansion)
- 03: `dev-m3:0` / `dev-m3` — “The search reindex is still ongoing — index rebuild hasn't completed.” — found via “index rebuild stuck” / question

### Costs / latency (live)

Per example plan: `planMs` 5824–7590 ms, `inputTokens` 595–597, `outputTokens` 811–1015 (Meta). Pipeline plan+answer combined: 7410–14925 ms. Total this task 12 attempts, reserved 1.20, cumulative 15.70/20 (prior 14.50). No Bedrock/Titan, no AWS SDK installed. All limits enforced; timeout/fallback preserves original structured+FTS answer.

## Remaining failure / limitation

- **Citation gap:** `why_delayed` currently generates claims from `task.blockedReason` (structured) only; `statementDocs` are collected for context but `buildClaims` does not emit `meeting` citations for the delay fact. Hence even when expansion uniquely retrieves a paraphrased transcript, final `claims[].evidence` remains `task` only — no meeting citation. This is **preserved grounding** (no invented claim) but means expansion's benefit is retrieval-only today.
- **One question search parity:** 2 of 3 docs are already found by full-question FTS; unique expansion value shown only in 02. Broad corpus gain not measured (held-out frozen; not iterated).
- **Postgres FTS not live-verified:** InMemory lexical stand-in used; Postgres `ts_rank` path is code-identical but not exercised due to missing local DB / SSH cert window. Not claimed as verified.
- No vector search claimed; this is model-assisted lexical retrieval.

## Deviations

- Added `searchQueries` to `AskPlan` (max 3 ×160, optional) — minimal compatible extension authorized by brief; old callers unaffected.
- Fixed lint empty-catch and `historyCoverage.test.ts` `any` disables to keep `pnpm lint` green (touched `apps/server/src/db/historyCoverage.test.ts`).
- No new dependency, no Bedrock, no embedding service, no agent framework.

## Files changed outside "Owns"

- `packages/shared/src/api/v2/retrieval.ts` — narrow plan schema slot (authorized)
- `apps/server/src/db/historyCoverage.test.ts` — lint disables only (outside owns, trivial)
- `docs/v2/START_HERE.md` not changed in this slice (checkpoint update deferred to lead); `PHASE_2-META-RETRIEVAL.md` is the new artifact.

## Requests

None — no new contract, dependency, or hosted change needed. If citation of meeting statements is desired for `why_delayed`, propose a follow-up to optionally cite corroborating `statement` evidence alongside the task fact (still grounded, still revision-bound) — not implemented here.

## How to verify

```powershell
git log --oneline -5
pnpm --filter @office/shared typecheck
pnpm --filter @office/server typecheck
pnpm --filter @office/server lint
pnpm --filter @office/server exec vitest run src/ask/v2/expansion.test.ts --reporter=verbose
cat docs/benchmarks/v2/meta-retrieval-dev.json
cat docs/benchmarks/v2/meta-retrieval-paired.json
cat docs/benchmarks/v2/meta-retrieval-ledger.json
cat docs/reports/v2/PHASE_2-META-RETRIEVAL.md
# offline replay (zero new spend):
pnpm --filter @office/server exec tsx meta-retrieval-paired.ts  # if runner kept; otherwise paired JSON already shows isolation
```

Retain raw evaluation scores: `docs/benchmarks/v2/final-measurement-*` unchanged; this slice does not re-tune corpus/scorer.

## Open questions

- Should `why_delayed` optionally cite corroborating meeting `statement` evidence (with `startOffset/endOffset`) when expansion finds a linked transcript, keeping task as primary fact?
- Confirm whether to run a bounded Postgres `tsvector` live check (requires local `pnpm db:start` or refreshed cloud cert) before claiming FTS parity — currently honest InMemory-only demonstration.

## Next

Stop after this slice. No Phase 3/deployment. If no citation gain is acceptable, keep safe fallback (original retrieval). If meeting citation is wanted, file a small follow-up to wire `statementDocs` into `why_delayed` claims with proper `statement` authority checks — no broader scope.
