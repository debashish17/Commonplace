# Phase 1 completion — memory + retrieval foundation

Work package / gate: V2-1A–1D / V2-G1
Status: **partial after lead recheck**. See `PHASE_1-review.md`, “Current recheck”.
The implementation claims below were checked against dec1f28; ingestion, SQL
retrieval, revision/snapshot wiring and worker safety still require completion,
in addition to the unavailable live-DB acceptance. Small review fixes were applied
directly; Phase 2 remains unstarted.
Committed after `f52b3fb` (review). Phase 2 not started.

## 1. Persistent jobs / outbox (finding 1)

- `indexing/jobs.ts`: `JobBackend` (claim/complete/fail/recordProcessed)
  + `InMemoryJobBackend` + `IndexingWorker` (leases, retry≤3, backoff
  hook, revision fence before mark-done, crash recover). `SqlJobBackend`
  (`indexing/sql.ts`) drives `indexing_jobs` + `SKIP LOCKED`.
- Transactional enqueue: `saveChanges`/`createMeeting`/approve write
  `indexing_jobs` rows in the same DB tx (in-memory mirror via injected
  backend, repo opts). Tests prove: duplicate-idempotent enqueue,
  restart via a fresh worker over the same backend, late-revision fence,
  atomic stale rollback (no state/audit/job on conflict).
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
  coverage gaps; `toMemoryEvents` keeps real revisions.
- Shared `StaleConflictBody` unchanged; route maps it to 409
  `stale_conflict` (unchanged `conflict` for non-pending).

## 3. Postgres FTS + executable flow (finding 4)

- `evidence_documents.tsv` + `entity_links` composite-workspace keys;
  `PostgresMemoryStore.searchFts` runs `plainto_tsquery` (no JS scan in
  the PG path; memory store mirrors the lexical contract for tests).
- `structuredHistory` (approved dates as-of) and link-constrained
  retrieval are wired; `compareVariants` executes
  structured→FTS→hybrid over the same frozen sources and publishes
  per-variant source lists (deterministic, fake-vector note attached).
  `deps.ts` wires memory/indexing backends (V2 off by default;
  worker drains only when started).

## Verification

- Focused: 20 passed (stale/history/compare/proofs/comparison).
  Full server suite: 58 files, 317 passed + 40 skipped
  (DB-conditional, incl. FTS probe skip), `tsc` 0, `eslint src` 0.
- Postgres FTS + migration tests (`memory/postgres.test.ts`) skip
  without local DB — accepted as blocked, not proxied.

## Blocked / unverified (explicit)

- Live Postgres execution (RLS isolation, concurrency, FTS/vector
  relevance), real embeds + human quality, target/budget freeze,
  GPU measurement. No new dependency, paid call, hosted change, or
  Phase 2 work. Evidence semantics beyond fixture remain unverified.
