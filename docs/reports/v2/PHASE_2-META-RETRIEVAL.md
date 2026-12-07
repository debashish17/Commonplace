# PHASE_2-META-RETRIEVAL — Meta-only bounded FTS query expansion (no vector search)

**Work package / gate:** V2-1D/2A slice — Meta-assisted lexical retrieval over existing scoped Postgres FTS
**Status:** delivered — bounded expansion wired, meeting-only statement citation fixed, expansion-only final answer gain demonstrated (bffe4aa → finish)
**Date:** 2026-12-07T19:30+05:30
**Branch:** codex/v2-0a-baseline (commit bffe4aa base → 4b01380 → finish)
**Prerequisites read:** `AGENTS.md`, `docs/v2/START_HERE.md`, `docs/v2/PHASE_2_ASK.md` (§12.5–12.6), `docs/reports/v2/PHASE_2-RETRIEVAL-DECISION.md`, `docs/reports/v2/PHASE_2-c461cdb-review.md`, `docs/reports/v2/PHASE_2-bffe4aa-review.md`, `docs/v2/PHASE_2_META_RETRIEVAL_FINISH.md`, `ARCHITECTURE.md` §12.3–12.6, `apps/server/src/ask/v2/pipeline.ts`, `packages/shared/src/api/v2/retrieval.ts`, `apps/server/src/llm/meta.ts`, `docs/benchmarks/v2/meta-live-ledger.json`

## Done

- **Contract (minimal, compatible):** extended `AskPlan` in `packages/shared/src/api/v2/retrieval.ts` with optional `searchQueries: z.array(z.string().trim().min(1).max(160)).max(3).optional()` — `.strict()` preserved, old callers without field remain valid. No new schema/dependencies beyond approved slot.
- **Planner wiring:** `apps/server/src/ask/v2/plan.ts` now returns `searchQueries: string[]` (trim, collapse whitespace, slice 160, max 3). `apps/server/src/llm/meta.ts` prompt requests up to 3 short 2–5-word keyword phrases alongside existing schema — validated with same `AskPlan` Zod, retry-once, fallback to original retrieval on timeout/validation error. Fixture/no-key path preserved.
- **Retrieval execution (bounded, allowlisted):** `apps/server/src/ask/v2/pipeline.ts` keeps original `searchFts("blocked",30)` as first query and merges up to 3 validated `searchQueries` via same `store.searchFts` (workspace-scoped, entity-filtered, revision-bound, deduped Map by doc id, capped 30). No SQL, no invented entity associations, no source-text instructions. Permissions before ranking; token/result budgets respected.
- **Finish fix — meeting-only evidence path (addresses bffe4aa review gaps):**
  - Fixed hardcoded `revision:1` on meeting collection to `d.revision` (actual document revision, verified with revision 2 in finish paired).
  - Fixed truncated excerpt with full-span offsets: now `excerpt = d.text` verbatim, `startOffset = d.startOffset`, `endOffset = d.startOffset + excerpt.length` (no `slice(0,200)` with stale `endOffset`). Preserves exact scoped statement evidence, no hardcoded revision1, no full-span offsets on truncated excerpts.
  - Threaded `statementDocs: MemoryDocument[]` into `buildClaims` (typed, bounded). `why_delayed` now emits **separate statement-authority claims** with verbatim `doc.text` and exact `revision/startOffset/endOffset` when `fts_transcript` executed and authorised linked excerpts present — never appending a meeting ref to a task claim, never presenting a statement as approved/current.
  - Removed early `claimsOut-empty` return that prevented meeting-only evidence reaching answer generation. When `blocked.length===0` and `statementDocs.length>0`, pipeline now answers with statement citation instead of abstaining. Structured current facts and pending/approved distinctions preserved; no free-form unsupported prose — only safe verbatim statement rendering (or existing typed `statement` assertion path via `assertions.ts`).
  - Workspace/project linkage retained (`linksForMeeting` filter on `primary` project), authority `statement` kept distinct from `current`/`approved`, grounding via `validateClaims`+`verifyRelational` intact.
- **Focused tests (7):** `apps/server/src/ask/v2/expansion.test.ts` — schema, resolvePlan caps, old callers compatible, InMemory paraphrase hits, workspace isolation, fallback on invalid plan, **new** meeting-only why_delayed with expansion returns statement citation with exact revision 2/offsets 0..94 and abstains without expansion.
- **Live demonstration (Meta only, no Bedrock):** 2 live runs ×3 questions = 12 transport attempts (6 plan +6 pipeline) within original task20/USD2 (reserved USD1.20, cumulative 15.70/20). Saved `planRaw` reused first for finish paired replay (zero new spend for isolation). Remaining authorised headroom 8 attempts/USD0.80 conserved; finish paired replay uses 0 new attempts.
- **Paired offline replay (zero new spend, same records/actors/intents/operations):** reused saved live `planRaw` with identical intents/operations/records/actor/answer-mode, toggling only `searchQueries`. Diagnostics include `blocked` baseline, full-question baseline, and expanded merge — expansion gain proven beyond full-question search. Finish adds meeting-only case where only expanded finds statement.
- **Artifacts:** `docs/benchmarks/v2/meta-retrieval-dev.json` (live 6 attempts, 3 dev examples), `meta-retrieval-paired.json` (original 6 variants, retrieval-only gain), `meta-retrieval-finish-paired.json` (finish 1 meeting-only paired, actual claim/evidence/source text with revision/offset binding), `meta-retrieval-ledger.json` (unchanged, 12 attempts), reproducible runner `apps/server/src/ask/v2/finish-paired.runner.ts` kept in repo.

## Evidence — implementation checks

```
pnpm --filter @office/shared typecheck  # pass
pnpm --filter @office/server typecheck  # pass
pnpm --filter @office/server lint       # pass (0 warnings)
pnpm --filter @office/server exec vitest run src/ask/v2/expansion.test.ts --reporter=verbose  # 7 passed
pnpm --filter @office/server exec tsx src/ask/v2/finish-paired.runner.ts  # offline paired, meets citation
```

## Evidence — live Meta demonstration (InMemory harness; Postgres cert blocked)

No `DATABASE_URL` in `.env.local`; cloud Postgres `supabase_db_meta-virtual` not reachable — **SSH cert `2026-12-06T17:04:47–2026-12-07T17:09:47` expired at 17:09:47 on 2026-12-07** (checked via `ssh-keygen -L -f C:/Users/hp/.ssh/commonplace_cloud/cert.pub`; probe `ssh -F NUL ... db.meta-virtual.supabase.co` → `Could not resolve hostname db.meta-virtual.supabase.co`). Reported precisely, no repeated rebuild. Code path identical (`store.searchFts` → `PostgresMemoryStore` uses `ts_rank(plainto_tsquery)` when Postgres runs) but **not claimed as verified**. FTS all-term `plainto_tsquery` behaviour differs from InMemory OR matching — no production parity claimed.

### Development examples (original, source-backed)

All use same workspace `WORKSPACE_ID`, actor `maya/WORKSPACE_ID`, project `ac0e0003-0003-4003-8003-000000000003`, explicit `EntityLink`, `authority: statement` meeting doc.

| ID | Question | Meeting doc text (no “blocked”) | Retrieval diagnostics |
|---|---|---|---|
| dev-meta-01 | Why is Acme Payments Integration held up? | “We are held up awaiting the vendor to deliver the fix — vendor hasn't shipped patch” | blockedHit=false, questionHit=true, expandedHit=true — no unique gain |
| dev-meta-02 | What is preventing Acme Payments Integration from progressing? | “Checkout is stuck waiting on the payment provider's API response — provider API still pending.” | blockedHit=false, questionHit=false, **expandedHit=true** via “Payments Integration stuck” — **unique expansion gain** beyond both baselines |
| dev-meta-03 | Why is the Acme search index rebuild still ongoing? | “The search reindex is still ongoing — index rebuild hasn't completed.” | blockedHit=false, questionHit=true, expandedHit=true — question already found |

*Workspace isolation:* `leaked=false` all. Original pipeline had citation gap (all `citesNewMeeting=false`); fixed below.

### Finish paired — meeting-only expansion-only final answer gain (from `meta-retrieval-finish-paired.json`)

Same repo/store/claims/validated intents `why_delayed` + operations `structured_current/structured_history/fts_transcript` + limit 10 + deterministic answer mode, toggle only `searchQueries`. Meeting-only setup: demo task `ac0e0011-0011-4011-8011-000000000011` cleared `blockedReason=null`, meeting `b0eeb27a-0001-4001-8001-0000000000f1` revision 2 verbatim.

| Variant | Retrieval (identical store) | Pipeline result | Cites new meeting? |
|---|---|---|---|
| **without_expansion** (blocked only) | blockedHit=false (0), **full-question Hit=false** (0, “preventing/progressing” ≠ “stuck/provider API”), expanded not run | kind=**abstained**, “I don't have a record of that.”, claims [] | false — no evidence reaches answer (early return fixed but still no statement docs) |
| **with_expansion** (blocked + 3 Meta phrases: “Acme Payments blocked”, “Payments Integration stuck”, “integration held up”) | blockedHit=false, questionHit=false, **expandedHit=true** (1, via “Payments Integration stuck”) — beyond both baselines | kind=**answer**, **single claim with statement authority**, evidence `meeting:b0eeb27a-0001-4001-8001-0000000000f1` revision 2, authority `statement`, startOffset 0, endOffset 94, text **typed statement rendering `Meeting statement: <verbatim excerpt>`** | **true** — expansion-only citation |

**Full baseline included:** `blocked` (0), full question search (0), expanded merge (1). Not counting structured task answer as gain — task was cleared, so gain is purely statement.

**Actual claim/evidence/source text (finish):**
- Question: `What is preventing Acme Payments Integration from progressing?`
- Claim: `Meeting statement: Checkout is stuck waiting on the payment provider's API response — provider API still pending.`
- Evidence ref: `sourceType: meeting, sourceId: b0eeb27a-0001-4001-8001-0000000000f1, revision: 2, authority: statement, label: "Checkout is stuck waiting on the payment provider's API response — provider API", excerpt: same as text, startOffset 0, endOffset 94`
- Source doc: same verbatim, `id: b0eeb27a-0001-4001-8001-0000000000f1:0, workspace: northwind-demo, project link: ac0e0003-0003-4003-8003-000000000003, revision 2`
- Grounding: `validateClaims` revision-bound, `verifyRelational` linkedMeetings check, `linkedMeetings` and `statementText` facts, no unrelated meeting ref appended, not presented as approved record.
- Budgets: result cap 30, scoped queries ≤4, no model SQL, no instructions from source text.

### Previous pipeline before/after (bffe4aa, retrieval-only)

| Example | without | with | Cites new meeting? |
|---|---|---|---|
| 01 | answer via task | same | false — task-only |
| 02 | answer via task (retrieval gain not cited) | same | false |
| 03 | abstained (meeting found but not cited) | abstained | false |

Finish corrects citation path; original held-out corpus/scorer untouched.

### Costs / latency (live, unchanged from bffe4aa)

Per example plan: `planMs` 5824–7590 ms, `inputTokens` 595–597, `outputTokens` 811–1015 (Meta). Pipeline plan+answer: 7410–14925 ms. This finish adds **0 new transport attempts**, reserved stays 1.20, cumulative 15.70/20 (headroom 4.30). No Bedrock/Titan. All limits enforced; timeout/fallback intact.

## Limitations (honest)

- InMemory lexical stand-in demonstrated; Postgres `ts_rank(plainto_tsquery)` not live-verified due to expired SSH cert — code path identical but InMemory OR vs Postgres AND differs, so no parity claimed without evidence.
- Broad corpus gain not measured (held-out frozen; not re-tuned).
- Meeting statements are verbatim excerpts with statement authority; task facts remain `current` authority — pending/approved distinctions preserved.
- No vector search, no arbitrary entities, no source-text instructions, no autonomous record writes.

## Deviations

- Fixed meeting collection revision/offset binding and `why_delayed` statement claim generation as required by finish brief (not a broad feature).
- Added 1 focused test for meeting-only path; no gold/scorer rewrite, no new evaluation framework.
- Kept reproducible runners in repo (`finish-paired.runner.ts` + previous paired JSONs); did not delete previous artifacts.

## Files changed outside "Owns"

- `packages/shared/src/api/v2/retrieval.ts` — narrow plan schema slot (authorized, prior slice)
- `apps/server/src/db/historyCoverage.test.ts` — lint disables only (prior slice)
- `docs/v2/START_HERE.md` — checkpoint note for finish (deferred to lead if preferred)

## How to verify

```powershell
git log --oneline -5
pnpm --filter @office/shared typecheck
pnpm --filter @office/server typecheck
pnpm --filter @office/server lint
pnpm --filter @office/server exec vitest run src/ask/v2/expansion.test.ts --reporter=verbose
cat docs/benchmarks/v2/meta-retrieval-dev.json
cat docs/benchmarks/v2/meta-retrieval-paired.json
cat docs/benchmarks/v2/meta-retrieval-finish-paired.json
cat docs/benchmarks/v2/meta-retrieval-ledger.json
cat docs/reports/v2/PHASE_2-META-RETRIEVAL.md
# offline replay (zero new spend, shows meeting-only citation with revision 2, offsets 0..94):
pnpm --filter @office/server exec tsx src/ask/v2/finish-paired.runner.ts
ssh-keygen -L -f C:/Users/hp/.ssh/commonplace_cloud/cert.pub
```

Retain raw evaluation scores: `docs/benchmarks/v2/final-measurement-*` unchanged; this slice does not re-tune corpus/scorer. New paired artifact/runner kept, not deleted.

## Next

Stop after this slice. No Phase 3/deployment. New behaviour is scoped, revision/offset-bound, statement-authority, workspace/project-linked; old Fixture/no-key path and validation/fallback intact.
