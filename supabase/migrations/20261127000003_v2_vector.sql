-- V2-1D vector migration (allocated by V2-1A). Requires the pgvector
-- extension in the target database. Stores chunk embeddings for hybrid
-- retrieval alongside `evidence_documents` (JSON fallback added in _02).
-- Fake vectors prove plumbing only, not semantic quality.

CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE public.evidence_documents
  ADD COLUMN IF NOT EXISTS embedding vector;

-- Do not create an HNSW index on an unconstrained vector column: pgvector
-- rejects it with "column does not have dimensions" (SQLSTATE 22023).
-- Provider/model/dimension approval is still pending (V2-1D prerequisite).
-- A subsequent migration must add a dimension-specific index, scoped to
-- compatible model versions, once that configuration is approved. Keeping
-- storage unindexed here lets the structured/FTS baseline start without
-- inventing an embedding dimension. Vector-index acceptance remains open.
