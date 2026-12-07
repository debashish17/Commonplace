# PHASE_2-RETRIEVAL-DECISION — semantic retrieval: plumbing audit, provider decision, integration plan

**Status:** prepared — no provider selected, no paid call, no code mutation — lead decision required
**Date:** 2026-12-07
**Branch:** codex/v2-0a-baseline
**Prerequisites read:** `AGENTS.md`, `docs/v2/START_HERE.md`, `docs/v2/PHASE_1_MEMORY.md` (V2-1D), `docs/reports/v2/1D.md`, `docs/reports/v2/PHASE_2-FINAL-MEASUREMENT.md`, `docs/reports/v2/PHASE_2-d325945-review.md`, `docs/ARCHITECTURE.md` §12.3-12.6, `docs/V2_IMPLEMENTATION_PLAN.md` §4.2/5, `supabase/migrations/20261127000002_v2_jobs.sql`, `supabase/migrations/20261127000003_v2_vector.sql`, `apps/server/src/embeddings/provider.ts`, `apps/server/src/indexing/jobs.ts`, `apps/server/src/indexing/sql.ts`, `apps/server/src/memory/{documents,store,postgres}.ts`, `apps/server/src/retrieval/{search,hybrid}.ts`, `apps/server/src/ask/v2/pipeline.ts`, `apps/server/src/{env,deps,llm/types}.ts`, `.env.example`, `docs/benchmarks/v2/{corpus,questions,labels,corpus-manifest,final-measurement-results,final-measurement-offline}.json`, official docs `docs.aws.amazon.com/bedrock/latest/userguide/titan-embedding-models.html` and `aws.amazon.com/bedrock/pricing` (dynamic), `dev.meta.ai/models`

## 1. Plumbing audit — what exists vs. what is disconnected

### Embedding interface (exists, fake only)
- `apps/server/src/llm/types.ts:50-60` defines `EmbeddingClient { embed(texts): Promise<number[][]>; providerKey }` and `EmbeddingConfig { providerKey, dimension, model }`.
- `apps/server/src/embeddings/provider.ts` implements **only** `FakeEmbeddingClient` (deterministic SHA-256 hash vectors, no network, `cosine` helper). File header states "plumbing only, Phase 1D.2" and "real provider replaces this behind `EmbeddingClient` once authorised". No real provider class exists.
- `apps/server/src/env.ts:37-40` parses `V2_EMBEDDING_PROVIDER`, `V2_EMBEDDING_MODEL`, `V2_EMBEDDING_DIMENSION` but `deps.ts:95-137` **never constructs** an `EmbeddingClient` from them. `buildDeps` creates `memoryStore`/`InMemoryJobBackend`/`SqlJobBackend` but leaves embedding wiring absent. Env vars are read and otherwise unused.
- `.env.example` documents the three vars as "provider/model/dimension; no provider chosen yet" — accurate.
- No `apps/server/src/embeddings/{bedrock,titan,cohere}.ts` exists. No `EmbeddingClient` is registered in `Deps`.

**Result:** interface exists, fake proves call plumbing, no real network provider is wired. Fake vectors cannot support any semantic quality claim (as `1D.md` correctly states).

### Jobs / worker / revision fencing (exists, durable, not embedding-aware)
- `apps/server/src/indexing/jobs.ts`: `InMemoryJobBackend` + `IndexingQueue` + `IndexingWorker` with `MAX_ATTEMPTS=3`, `LEASE_MS=5000`, `BACKOFF_BASE_MS=500`, idempotency via `contentHash(sourceId|revision|hash|modelKey)`, `leaseToken` UUID per claim, `pendingWorkspaces`, `publish` fenced by `leaseToken+leaseUntil` + `processedRevision` + deletion fence. `SqlJobBackend` (`indexing/sql.ts`) mirrors this with `SELECT ... FOR UPDATE SKIP LOCKED`, advisory lock via `pg_advisory_xact_lock(hashtext(workspaceId||':'||sourceId))`, and **atomic** `publish` (lock job row, validate token+expiry, revision fence via `indexing_sources`, `pgWriteEvidence`, record `indexing_sources`, finish job in one transaction).
- `apps/server/src/memory/postgres.ts:51-133` `pgWriteEvidence` already handles revision tombstones, live-max fencing, advisory lock, and `deleted` flag; shared by store and atomic publish.
- `apps/server/src/indexing/sql.ts:266-318` `createIndexingWorker` segments `meeting` via `segmentMeeting`, or synthesises docs for `milestone/task/commitment` via `recordDocument`; throws on unknown source (fail→retry). It **does not call** any `EmbeddingClient`; it produces `MemoryDocument[]` only. Embedding generation is not part of the build path.
- Migration `20261127000002_v2_jobs.sql` creates `indexing_jobs` + `embedding_json`/`model_key` columns on `evidence_documents`. The table is RLS-gated (`is_workspace_member`) and `idempotency_key` unique.

**Result:** durable, crash-safe, revision-fenced queue is proven (9 jobs/embeddings/hybrid/search tests pass, 306+39 skipped). Embedding is not integrated into the worker; jobs write text documents only.

### Memory / retrieval stores (exists, FTS only)
- `apps/server/src/memory/documents.ts` segments meetings into `SEGMENT_MAX_CHARS=500` paragraph/sentence bounded chunks preserving `startOffset/endOffset/speaker/occurredAt`.
- `apps/server/src/memory/store.ts` (`InMemoryMemoryStore`) and `apps/server/src/memory/postgres.ts` (`PostgresMemoryStore`) implement `MemoryStore`: `upsertDocuments` with tombstone/deletion/sourceMax fences, `documents`, `searchFts` (in-memory lexical stand-in vs. `ts_rank(plainto_tsquery)` on `ed.tsv`), `deleteDocuments` with durable `indexing_sources.deleted` fence, `addLink` with authorised endpoint validation, `linksForMeeting`.
- Migration `20261127000001_v2_documents.sql` (implied) provides `evidence_documents { id, workspace_id, source_type, source_id, revision, authority, text, speaker, start_offset, end_offset, occurred_at, content_hash, deleted, tsv, embedding_json, model_key }`.
- `apps/server/src/retrieval/search.ts` implements `tokenize`/`ftsSearch` (stopword filtered, score = term overlap), `structuredCurrent`/`structuredHistory` over `Repo`, and `searchEvidence` (permissions before ranking, revision revalidation, `linkedEntityId` filter, `occurredAt` filter).

**Result:** scoped, permission-first structured + FTS retrieval over operational records is the current production path. `Ask` pipeline uses it (see below). No vector search is exercised.

### Hybrid / vector (plumbing only, not wired to Ask)
- `apps/server/src/retrieval/hybrid.ts` defines `HybridHit`, `RRF_K=60`, `CONTEXT_TOKEN_BUDGET=8000`, `hybridSearch({ docs, structuredIds, query, vectorFor, queryVector, onVectorOutage })` doing RRF over `structured + ftsSearch + cosine(vectorFor, queryVector)` and `applyContextBudget` (authoritative-first). `structuredCurrent` is imported but `void`-ed; `vectorFor` is optional; outage degrades to structured+FTS.
- Unit tests prove RRF/dedup/budget but call `hybridSearch` directly with fake vectors; **no production caller** invokes it. `apps/server/src/ask/v2/pipeline.ts:134-1140` never imports `hybridSearch`; it loads `projects/accounts/people → resolveEntities → resolveInterval → plan union → loadTarget per projectId → structuredCurrent via repo → MemoryStore.searchFts("blocked",30)` filtered by `linksForMeeting`, then `buildClaims` with deterministic structured facts and `validateClaims`. Vector retrieval is never dispatched.
- Migration `20261127000003_v2_vector.sql` adds `evidence_documents.embedding vector` via `CREATE EXTENSION IF NOT EXISTS vector` but **intentionally leaves it unindexed**: comment states "Do not create an HNSW index on an unconstrained vector column: pgvector rejects it ... Provider/model/dimension approval is still pending. A subsequent migration must add a dimension-specific index". This is correct — pgvector `vector` without dimension cannot have `HNSW`/`IVFFLAT`.

**Result:** hybrid RRF code and vector column storage exist but are disconnected from the worker and from Ask. Semantic retrieval is not live.

### Remaining gaps to wire (no generic framework)
1. Real `EmbeddingClient` implementation for chosen provider (see §3).
2. Dimension-specific `evidence_documents.embedding` HNSW migration.
3. Worker path to embed chunk texts and populate `embedding` + `embedding_json`/`model_key`/`contentHash` before atomic publish (or separate post-publish embedding update fenced by same revision).
4. `Ask` retrieval dispatch to embed the query and call `hybridSearch` (or Postgres `pgvector` `<=>`) with permissions-first filtering and outage fallback to structured+FTS.
5. `deps.ts`/`env.ts` wiring to construct the chosen client only when `V2_EMBEDDING_*` are set; approvals must not wait for embeddings (degraded mode).
6. Local rebuild command already implied by `IndexingWorker.drain`; no new service needed.

## 2. Provider investigation — official docs, catalog ≠ access

### Meta API (owner has account, but no embedding model listed)
- Catalog inspected 2026-12-07: `https://dev.meta.ai/models` lists Muse Wonder / Wonder Full, Muse Spark 1.3/1.2/1.1/1.2-contributor/1.3-contributor, Muse Ember, Muse Voice Transcribe, Muse Image, Muse Glimmer, SAM 3.1 — **no embedding model**.
- `https://api.meta.ai/v1` is the existing chat/completions endpoint used by `MetaLlm` via OpenAI SDK; official docs for that endpoint show `chat.completions.create` with `response_format`/`reasoning_effort`, not an embeddings endpoint. No `embeddings.create` model is documented for Meta chat models.
- The task directive is correct: do not assume Muse Spark/chat models support embeddings. Conclusion: **Meta cannot be recommended as embedding provider** despite owner having a Meta API key for generation. Generation stays on `muse-spark-1.3-contributor` via `LLM_MODEL`/`LLM_BASE_URL`; embeddings must come from a different provider on an existing account.

### Amazon Bedrock (owner has account — viable)
- Bedrock user guide `titan-embedding-models.html` (fetched 2026-12-07) documents:
  - `amazon.titan-embed-text-v2:0` — max input 8,192 tokens / 50,000 chars, output **1,024 (default), 512, 256** dimensions, on-demand + provisioned throughput, languages 100+ preview, optimized for retrieval.
  - `amazon.titan-embed-text-v1` docs exist for G1 as well (not primary).
  - Models generate `(1 x n)` vector; similarity is computed by vector DB (pgvector), not model. Batch jobs supported for indexing.
  - Throttled by RPM, not TPM.
- Bedrock pricing page `aws.amazon.com/bedrock/pricing` lists per-model pricing dynamically. Amazon Titan section confirms per-1M-token input pricing (rendered via JS pricing map; exact cents must be confirmed in console before authorization). The page and the doc together constitute the authoritative source for model availability. Catalog listing was **not** taken as proof of access; access requires `bedrock:InvokeModel` for `amazon.titan-embed-text-v2:0` in the target region/IAM — to be verified once before spend.
- Alternative on same Bedrock account: Cohere Embed English v3 (`cohere.embed-english-v3`, 1024 dims) and Multilingual v3 (`cohere.embed-multilingual-v3`, 1024 dims) are also Bedrock-offered embedding models. Docs confirm Cohere Embed via Bedrock; pricing for Cohere Embed is higher per query and provisioned cost is `$7.12/h` (embed-3) — Titan is cheaper for this workload.

### What is not recommended
- No new framework/service (no Pinecone, no separate vector DB, no new package). Reuse Supabase Postgres + `pgvector` already enabled.
- No third-party account beyond owner’s existing Meta (generation only) + Amazon Bedrock (embeddings) + Supabase (storage).
- Do not invent dimension — 1024 is the documented default for Titan V2; 512/256 are selectable but require matching pgvector dimension and reindex if changed.

## 3. Concrete recommendation — at most two options, exact model/dimension

### Option A — Primary (recommend)

- **Provider:** Amazon Bedrock (existing AWS account)
- **Model:** `amazon.titan-embed-text-v2:0` (Titan Text Embeddings V2)
- **Dimension:** **1024** (Titan V2 default; pgvector `vector(1024)`). Document 512/256 as selectable downsizes with reindex, but **propose 1024** for first integration — matches Bedrock default, avoids re-embed if higher fidelity is later needed. Store `model_key = "bedrock/titan-v2:1024"` (include provider/model/dimension) and `contentHash` per chunk to fence incompatible mixes.
- **Auth:** AWS IAM `bedrock:InvokeModel` for that model in chosen region (e.g., `us-east-1`), via standard SDK `BedrockRuntimeClient` with `InvokeModelCommand` (`body: JSON.stringify({ inputText, dimensions, normalize })`). Credentials from environment/IAM role — never committed. Reuse existing Bedrock access; verify `ListFoundationModels` / trial `InvokeModel` (one short text, count as 1 request) before indexing.
- **Why:** cheapest, latency-optimized for retrieval, supported for batch indexing, no new vendor, 8,192-token window fits `SEGMENT_MAX_CHARS=500` chunks without truncation, documented 1024 dims directly map to `pgvector`.

### Option B — Fallback if Bedrock Titan access is denied or cost policy blocks Amazon

- **Provider:** Same Bedrock account
- **Model:** `cohere.embed-english-v3` (English, 1024 dims) — or `cohere.embed-multilingual-v3` (1024 dims) if cross-language queries are required. Use **1024** likewise. Auth identical (`bedrock:InvokeModel` for that Cohere ID). Pricing is per-query/512-token chunk and higher — use only if Titan is unavailable or multilingual quality measured better.

Do **not** list Meta as an embedding option; it is generation-only.

## 4. Integration plan — exact files, migration compatibility, bounded cost

### Files to add/edit (no other ownership changes)

| File | Action |
|---|---|
| `apps/server/src/embeddings/bedrockTitan.ts` (new) | Implements `EmbeddingClient` via `@aws-sdk/client-bedrock-runtime`. `embed(texts: string[])` batches up to Bedrock RPM limits, calls `InvokeModel` with `inputText` (one per call; or bulk wrapper), parses `embedding` from response JSON, returns `number[][]`, sets `providerKey = "bedrock/titan-v2:1024"`. Handles throttling with bounded retry (one) + fail-degraded. No key logging. |
| `apps/server/src/embeddings/cohereBedrock.ts` (new, only if Option B chosen) | Same interface for Cohere `cohere.embed-english-v3`, input shape `{ texts, input_type: "search_document" | "search_query" }`, parse `embeddings`. |
| `apps/server/src/embeddings/provider.ts` | Keep `FakeEmbeddingClient` for tests/offline. Export `createEmbeddingClient(env: Env): EmbeddingClient | null` factory that returns real client when `V2_EMBEDDING_PROVIDER=bedrock` + `model`/`dimension` match allowlist, else `null` (degraded). |
| `apps/server/src/env.ts` | Validate `V2_EMBEDDING_PROVIDER` allowlist (`bedrock` only initially), `V2_EMBEDDING_MODEL` against `amazon.titan-embed-text-v2:0` / `cohere.embed-*`, dimension must be `1024` (or `512`/`256` if explicitly switched). |
| `apps/server/src/deps.ts` | Wire `embedding: EmbeddingClient | null` into `Deps` when `env.V2_EMBEDDING_*` valid; pass into `indexing` worker factory. Approvals do not await embedding. |
| `apps/server/src/indexing/sql.ts` + `jobs.ts` | Extend `createIndexingWorker`/`IndexingWorker.build` to call `embedding.embed(chunkTexts)` and produce `MemoryDocument` with `embedding` + `embedding_json`/`model_key = embedding.providerKey`/`contentHash`. Reuse existing atomic `publish` (`pgWriteEvidence` + `indexing_sources`) so embedding write is fenced by revision. Outage → worker records docs without vector (text still published), embedding backfill is a re-enqueue by `contentHash`. |
| `supabase/migrations/20261127000004_v2_vector_hnsw.sql` (new) | `ALTER TABLE public.evidence_documents ALTER COLUMN embedding TYPE vector(1024) USING embedding::vector(1024); CREATE INDEX IF NOT EXISTS evidence_documents_embedding_hnsw ON public.evidence_documents USING hnsw (embedding vector_cosine_ops) WITH (m2=16, ef_construction=64);` + `COMMENT ON COLUMN public.evidence_documents.embedding IS 'titan-v2 1024, model_key fenced; mixes rejected'`. Migration must run after `20261127000003`; keeps storage backward-compatible (existing rows NULL). If 512 chosen, change type + index accordingly. |
| `apps/server/src/memory/postgres.ts` | Add `searchVector(claims, queryVector, limit)` using `ORDER BY embedding <=> $1` with `WHERE workspace_id = $ claims.workspaceId AND deleted = FALSE AND embedding IS NOT NULL` and post-filter by `model_key = $ expected` (never mix). Add `searchHybrid` that unions `searchFts` + `searchVector` + `structuredCurrent` via `hybridSearch` RRF. |
| `apps/server/src/retrieval/hybrid.ts` | Add Postgres path helper `hybridSearchPostgres` or extend `hybridSearch` to accept `vectorHits` from `searchVector`. Keep `onVectorOutage` fallback. |
| `apps/server/src/ask/v2/pipeline.ts` | Branch `if (deps.embedding && store?.searchVector)` to embed query via `embedding.embed([question])` then `searchEvidence` hybrid; else keep current `store.searchFts` structured+FTS determinism. Collect `statementDocs` via hybrid hits filtered by `linksForMeeting` as before. |
| `apps/server/src/http/routes.ts` + `apps/server/src/ask/v2/budgetedLlm.ts` | Propagate `queryEmbeddingMs`/`tokens` into metrics (no prompt/record logging). |

No new dependencies beyond `@aws-sdk/client-bedrock-runtime` (already used elsewhere or allowlisted at review). If SDK is new, it is the single approved addition; no Pinecone/Redis/graph DB.

### Migration compatibility

- Existing `20261127000003` column `embedding vector` (untyped) is **altered** to `vector(1024)` in the new migration — pgvector requires `USING` cast; unindexed state is preserved until provider decision. No data loss (NULL for old rows).
- `embedding_json JSONB` / `model_key TEXT` from `_02` remain as fallback and for `FakeEmbeddingClient` debugging; new `embedding vector(1024)` is authoritative for pgvector.
- `indexing_jobs.model_key` fences: jobs enqueued with old `model_key` are re-enqueued with new key; stale completions never overwrite newer revision (existing `processedRevision` fence covers dimension change).
- Dimension switch (1024→512) would require `ALTER TYPE vector(512)` + re-embed and `REINDEX`; avoid unless measured latency/cost trade-off is demonstrated.

### Bounded acceptance experiment (no tuning against held-out)

**Scope:** Does semantic hybrid retrieval add measured value over scoped structured+FTS without inventing facts, within cost/latency caps. Uses existing `v2-corrected-20261127` corpus (120Q: 80 dev / 40 held-out) and scorer `v0-corpus-4`, but acceptance is gated on **dev** only to avoid held-out tuning.

**Precondition:** Owner verifies Bedrock `InvokeModel` for chosen model in one region (console or one-shot `InvokeModel` with 10-char text; one request). No bulk spend before this check.

**Experiment A — Offline dev comparison (no spend beyond dev):**
1. `V2_ENABLED=1 V2_EMBEDDING_PROVIDER=bedrock V2_EMBEDDING_MODEL=amazon.titan-embed-text-v2:0 V2_EMBEDDING_DIMENSION=1024` on local Supabase (`pnpm db:start` prereq).
2. Run migration `_04` (`supabase migration up` locally).
3. Reindex: enqueue all `meetings` (200) + `changes/milestones/tasks` sources via `IndexingWorker.drain`; count `done/failed/skipped`, measure wall time and total `input_tokens` (sum of chunk char/4.7 estimate and returned `embedding` count).
4. Query: `pnpm --filter @office/server exec tsx docs/benchmarks/v2/final-measurement-runner.ts --offline-only` twice — once `hybrid off` (current) and once `hybrid on` (FTS+vector RRF) over **dev 80 only**. Record `factualSupport` (literal diagnostic), `citationIntegrity`, `claimSupport` manual spot-check, `totalMs` vs `providerMs`, `Recall@5` over `acceptableEvidenceGroups` (custom retrieval subtask scorer, not answer scorer).
5. Pass criteria: `citationIntegrity 80/80`, `forbiddenHit 0`, `vector outage` degrades to structured+FTS (proved by temporary `onVectorOutage=true`), no cross-workspace/private leak, latency p50/p95 recorded, cost logged. **No threshold claims** that hybrid must beat FTS; report measured delta honestly as required by 1D.3/V2-G1.

**Experiment B — Held-out confirmation (one shot, frozen):**
- After dev passes, run the same hybrid vs baseline over **held-out 40** exactly once, with manifest hashes frozen, ledger updated. Publish `hybrid-dev-vs-fts.json` + `held-out-hybrid.json`. Do not iterate on held-out after seeing it.

**Tokens / cost estimate (cited sources):**
- Corpus chunks: `segmentMeeting` bounded `500 chars` per chunk; avg transcript ~300 chars → 1–2 chunks per meeting; 200 meetings ≈ 300 chunks + 12 milestones + 36 tasks + 22 changes ≈ 370 documents × ~125 tokens ≈ 46k tokens.
- Titan V2 via Bedrock: AWS pricing page (`aws.amazon.com/bedrock/pricing`, Amazon Titan) lists input per-1M-token price (JS-rendered; console confirms current cents). Using the lowest published Titan embedding tier as conservative headroom, 46k tokens < $0.01 even at $0.10/1M. Query embeddings: 120Q × ~20 tokens ≈ 2.4k tokens — negligible.
- Cap: **USD2.00** for the entire bounded experiment (index 200 meetings + 120 query embeds + one retry), well within **USD5.50 remaining headroom** (cumulative `14.50/20`, 55 attempts = `5.50`). Ledger stays conservative `attempts*0.1`; actual embed cost is far lower. Fail-closed: if Bedrock throttles, worker retries once then degrades.

### What remains a lead decision (this report does not decide)

- Approve provider/model/dimension (`bedrock / amazon.titan-embed-text-v2:0 / 1024` preferred).
- Approve single new dependency `@aws-sdk/client-bedrock-runtime` if not already present, and migration `_04`.
- Authorize **USD2.00** capped Bedrock embedding spend for the bounded experiment above (debit after one-shot InvokeModel access check). No further spend without re-authorization.
- Confirm target region and IAM allowance for `bedrock:InvokeModel` for that model ID (catalog listing ≠ access — explicit console check).
- Accept that Meta generation stays on `muse-spark-1.3-contributor` via Meta API; no Meta embedding.

## 5. Existing answer quality — grounded gaps that retrieval alone will not close

The audit artifact `docs/benchmarks/v2/held-out-source-audit.json` + `.md` (see §6) exposes the diagnostic `factualSupport 28/40` is **literal scorer** (ordered phrase + `factEvidence` citation + contradiction guard), not semantic precision. Distinguishing these prevents misreading 28/40 as 28 correct answers.

**Overall:** Both deterministic and live-enabled overall `28/40 factualSupport` and `40/40 citationIntegrity` (reviewer-corrected). `owner 0/6` is a name–ID literal mismatch, not a wrong-owner error: answers contain correct human names (`Leo Müller`, `Ava Rossi`, `Dan Okafor`, …) but scorer requires `eval-person-*` IDs — cited correctly by `task` source. `current 8/10` vs `history 6/8` reflects conservative literal ordering.

**Remaining product gaps independent of embeddings:**
- 12 `factualSupport false` are intentional scorer limits, not product bugs to tune.
- One useful live addition observed (`q-025` history `Go-live changed: 2026-11-01 became 2026-11-22`) and a few why-delayed date/history enrichments — not broad quality lift. Both modes `25/35` vs `28/40` overall show no regression, no broad lift.
- History beyond seeded `HistA` remains bounded (`6/8` both modes) — `valueAsOf` + snapshot coverage limits, not retrieval.
- Browser `f87d26a` My day still needs one `1 passed` after infra `waitOnline` fix — not retrieval.

**No product tuning against held-out was done**; held-out was previously consulted (as disclosed in `PHASE_2-FINAL-MEASUREMENT.md`), so it is not unseen independent data.

## 6. Artifacts and costs

**Artifacts owned by this task (only these are new):**
- `docs/reports/v2/PHASE_2-RETRIEVAL-DECISION.md` (this file)
- `docs/benchmarks/v2/held-out-source-audit.json` (machine-readable claim-by-claim comparison, 40 rows)
- `docs/benchmarks/v2/held-out-source-audit.md` (human-readable table)
- `docs/v2/START_HERE.md` checkpoint line for this decision (minimal edit)

**Preserved raw artifacts (unchanged):** `docs/benchmarks/v2/{corpus,questions,labels,corpus-manifest,final-measurement-results,final-measurement-offline,meta-live-ledger}.json` and `final-measurement-runner.ts`. No scorer/corpus/product mutation.

**Spend:** USD0 this task. No embedding provider called. Ledger remains `145 attempts / USD14.50 reserved of USD20` (prior `final-measurement` run). Headroom `USD5.50` (55 attempts) untouched; proposed capped embed spend `USD2.00` fits inside it and requires separate authorization before any call.

**How to verify (zero paid calls):**
```powershell
git log --oneline -5
cat docs/reports/v2/PHASE_2-RETRIEVAL-DECISION.md
cat docs/benchmarks/v2/held-out-source-audit.json | head -n 80
cat docs/benchmarks/v2/held-out-source-audit.md
# audit generated offline from corpus + labels + final-measurement-{results,offline}.json; no provider call
cat docs/benchmarks/v2/meta-live-ledger.json  # 145
# provider check (after decision only, capped):
# aws bedrock list-foundation-models --region us-east-1 | grep titan-embed
# aws bedrock-runtime invoke-model --model-id amazon.titan-embed-text-v2:0 --body '{"inputText":"hello world"}' --region us-east-1 /tmp/out.json
```

## 7. Open questions for lead review (decisions needed before 1D.2 wiring)

1. Approve `amazon.titan-embed-text-v2:0 / 1024` via Bedrock (Option A) or Cohere alternative (Option B)? If neither, V2-G1 stays unverified for semantic retrieval as stated in `1D.md`.
2. Approve migration `20261127000004_v2_vector_hnsw.sql` (vector(1024) + HNSW) and single dependency `@aws-sdk/client-bedrock-runtime`?
3. Authorize capped `USD2.00` Bedrock embedding spend for bounded dev→held-out experiment? Region/IAM to test?
4. Confirm that the bounded experiment’s dev-only gating is acceptable and that one-shot held-out confirmation will not be iterated.

**Next:** Stop after lead review. Do not start Phase 3 or wire embeddings until provider/dimension/spend are explicitly approved. No repeat paid evaluation, browser rerun, or DB reset in this task.

---
*Cited official sources 2026-12-07:* `docs.aws.amazon.com/bedrock/latest/userguide/titan-embedding-models.html` (Titan V2 model ID/dimensions 1024 default / 512 / 256, 8,192 tokens, RPM throttling) and `aws.amazon.com/bedrock/pricing` (Amazon Titan per-1M-token pricing, dynamic; console required for exact cents), `dev.meta.ai/models` (Muse catalog, no embeddings). Catalog listing was not taken as proof of access — IAM `InvokeModel` check required before any bulk indexing.
