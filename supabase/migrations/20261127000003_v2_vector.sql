-- V2-1D vector migration (allocated by V2-1A). Requires the pgvector
-- extension in the target database; local validation is blocked (Docker
-- absent). Stores chunk embeddings for hybrid retrieval alongside
-- `evidence_documents` (json fallback column added in _02); the index
-- itself uses cosine distance. Fake vectors (unit tests) prove plumbing
-- only — no semantic-quality claim is made from them.

CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE public.evidence_documents
  ADD COLUMN IF NOT EXISTS embedding vector;

CREATE INDEX IF NOT EXISTS evidence_documents_embedding_idx
  ON public.evidence_documents
  USING hnsw (embedding vector_cosine_ops);
