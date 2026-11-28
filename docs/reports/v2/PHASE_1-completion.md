# Phase 1 completion — memory + retrieval foundation

Work package / gate: V2-1A–1D / V2-G1
Status: **implemented; live-DB acceptance still blocked.** See
`PHASE_1-review.md` (findings 1–4) for the review baseline. Phase 2
not started. Committed after `dec1f28`.

## 1. Persistent jobs / outbox (finding 1)

- `indexing/jobs.ts`: `JobBackend` (claim/complete/fail/recordProcessed)
  + `InMemoryJobBackend` + `IndexingWorker` (leases, retry≤3, backoff
  hook, revision fence before mark-done, crash recover). `SqlJobBackend`
  (`indexing/sql.ts`) drives `indexing_jobs` + `SKIP LOCKED`.
- `createIndexingWorker`/`createMemoryPipeline` now ingest for real:
  authorised source resolution (meeting/milestone/task/commitment),
  segmentation + fenced upsert; late older writes are refused at the
  store and by `recordProcessed`, so stale data cannot be resurrected.
- Transactional enqueue: `saveChanges`/`createMeeting`/approve write
  `indexing_jobs` rows in the same DB tx (in-memory mirror via injected
  backend, repo opts). Tests prove duplicate-idempotent enqueue,
  restart via a fresh worker over the same backend, late-revision fence,
  atomic stale rollback (no state/audit/job on conflict), and that a
  worker actually indexes documents through the store.
- Evidence freshness + authorization (finding 2): stores keep latest
  revision only (upsert refuses older, tombstone horizon on delete),
  read path filters deleted rows and re-scopes by claims before any
  ranking. `addLink` validates meeting + entity in-workspace (memory
  via registry, Postgres via SELECT of both endpoints).

## 2. History + stale (finding 3)

- `proposed_changes.expected_revision` persisted (migration `_04`);
  Postgres approval loads it, compares with current `revision`, and
  reports real numbers (fabricated `(1,0)` removed). Multi-field and
  change-away-and-back conflicts covered by new tests; in-memory mirror
  unchanged in behavior.
- Snapshots: `history_snapshots` (Postgres) + in-memory capture on every
  approve; `valueAsOf` is workspace-scoped and snapshot-based with
  coverage gaps; `toMemoryEvents` keeps real revisions (audit `revision`
  persisted on both repos).
- Shared `StaleConflictBody` unchanged; route maps it to 409
  `stale_conflict` (unchanged `conflict` for non-pending).

## 3. Postgres FTS + executable flow (finding 4)

- `evidence_documents.tsv` + `entity_links` composite-workspace keys;
  `PostgresMemoryStore.searchFts` runs `plainto_tsquery` (no JS scan in
  the PG path; memory store mirrors the lexical contract for tests).
  `searchEvidence` prefers `store.searchFts` when present and filters
  by links/authority/as-of with source revalidation.
- `structuredHistory` (approved dates as-of) and link-constrained
  retrieval are wired; `compareVariants` executes
  structured→FTS→hybrid over the same frozen sources and publishes
  per-variant source lists (deterministic, fake-vector note attached).
  `deps.ts` wires memory/indexing backends (V2 off by default;
  worker drains only when started).

## Verification

- Focused: completion suites pass (proofs, stale, history, store,
  search, compare/comparison/postgres FTS probe). Full server suite:
  59 files, 322 passed + 40 skipped (DB-conditional, incl. FTS probe
  skip), `tsc` 0, `eslint src` 0.
- Postgres FTS + migration tests (`memory/postgres.test.ts`) skip
  without local DB — accepted as blocked, not proxied.

## Blocked / unverified (explicit)

- Live Postgres execution (RLS isolation, concurrency, FTS/vector
  relevance), real embeds + human quality, target/budget freeze,
  GPU measurement. No new dependency, paid call, hosted change, or
  Phase 2 work. Evidence semantics beyond fixture remain unverified.

## Next

Phase review for revised proof surfaces (live items remain gated);
Phase 2 stays unstarted.
