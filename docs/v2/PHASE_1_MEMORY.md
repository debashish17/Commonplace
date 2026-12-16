# Phase 1 — contracts, reliable history and retrieval

Start only after V2-G0 review and Phase 1 approval. Read START_HERE.md, G0 reports,
master plan sections 4–5 and ARCHITECTURE.md 12.3–12.6. Existing API schemas are
strict: compatibility must be designed, not assumed.

## V2-1A — lead prepares contracts; stronger review before implementation

### 1A.1 — record the contract decisions

Owns architecture/contract design documentation only. Specify evidence IDs and
revisions, actual-before audit events, history boundary, authority states, scoped
retrieval operations, task limits, date/timezone semantics and V2 response union.
Choose migration names and exact store interfaces. Retain legacy `/ask`; propose
`/ask/v2`. Define the transactional job hook and stale-proposal conflict response.
Pass: concrete schemas/examples and invalid cases, no unresolved cross-package
decision delegated to builders. New dependencies/provider choices remain explicit.

### 1A.2 — schemas and compatible slots

Needs approved 1A.1. Owns new `packages/shared/src/api/v2/**` and lead-approved
exports, `apps/server/src/llm/types.ts`, compatible adapter/fixture stubs, API
types/mock/HTTP slots, `deps.ts`, `env.ts`, route mounting and `.env.example`.
Add valid/invalid schema tests first. All generative calls remain behind LlmClient.
Pass: typecheck/contracts pass, old API and fixture remain unchanged, new feature
defaults off; unfinished slots cannot be reported as implemented behaviour.

### 1A.3 — contract review checkpoint

Stronger reviewer checks the diff, authority model, transaction boundaries,
permissions, revisions, old clients, offline mode and all unresolved decisions.
No product edits. Pass: approved contract snapshot and exact ownership for every
following task. Cheaper builders must stop if the snapshot is incomplete.

## V2-1B — historical truth

Owns `apps/server/src/db/{repo,postgres}.ts`, new `memory/history*`/`events*`,
receipts, their tests and the migration allocated by 1A. Tasks are sequential.

### 1B.1 — provenance migration and baseline snapshots

Add stable audit/change links, revision storage and explicit history coverage.
Test migration from existing data; backfill only unambiguous links. Unknown past
state stays unknown. Pass: existing receipts load; new fields obey workspace RLS;
no operational values change merely because migration/indexing ran.

### 1B.2 — atomic approval and stale conflicts

Needs 1B.1. Write competing-proposal/retry/rejection tests first. Lock target and
proposal, check expected state, record actual before/after and commit atomically.
Mirror behaviour in memory. Pass: second stale approval cannot overwrite current
state; rejection has no state transition; rollback leaves no partial audit/job.

### 1B.3 — history queries and direct receipts

Needs 1B.2. Implement authorised as-of/history reads and direct receipt linkage.
Test identical changes, missing legacy provenance, timestamp boundaries and actor
identity. Pass: historical answers can use reliable coverage metadata; no guessed
legacy history. Package checks and report precede V2-1C.

## V2-1C — scoped structured and full-text retrieval

Owns allocated `memory/{documents,links,store,postgres}*`, `retrieval/**` and new
retrieval migrations. Changes to shared contracts return to the lead.

### 1C.1 — evidence documents and authorised links

Needs V2-1B. Store source/revision/offset/authority and explicit entity links.
Segment by speaker/paragraph and bounded size without invented timestamps.
Tests cover same-room unrelated meetings and cross-workspace linked records.
Pass: private notes excluded; unresolved entity associations remain unresolved.

### 1C.2 — SQL tools and PostgreSQL full-text search

Needs 1C.1. Structured tools answer counts, dates, owners and history. FTS searches
eligible evidence with limits; permissions apply before content reaches ranking
or models. Pass: real Postgres isolation and relevance tests; corrected baseline
compared with original pipeline. Missing local DB blocks this acceptance.

## V2-1D — durable indexing and hybrid search

Needs V2-1C plus authorised embedding provider, dimension and spend.
Owns `indexing/**`, `embeddings/**`, retrieval and allocated migrations; only
assigned lead edits transaction hooks/dependency wiring.

### 1D.1 — job lifecycle

Write jobs transactionally with source changes. Implement leases, attempt limits,
retry/backoff, idempotency and revision ordering in the existing process. Test
crash, duplicate delivery and rollback before adding network embeddings.
Pass: no lost committed change and no older job replacing a newer revision.

### 1D.2 — embeddings and invalidation

Needs 1D.1. Add injectable provider and versioned chunks/model dimensions. Index
transcript statements separately from approved values. Test update/delete/revoke,
rebuild and provider outage. Pass: stale/inaccessible content cannot enter model
context; approvals never wait for embedding service. Fake vectors prove plumbing
only; real provider results needed for semantic-quality claims.

### 1D.3 — rank fusion, context budget and V2-G1

Needs 1D.2. Implement RRF/deduplication and bounded context; preserve authoritative
current values. Compare structured, FTS and hybrid variants on frozen cases.
Pass: real DB/security/recovery tests and quality/latency/cost report. Additional
reranking requires measured benefit and any provider approval. Stop at V2-G1.
