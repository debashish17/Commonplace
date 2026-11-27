-- V2-1D durable indexing jobs (allocated by V2-1A).
-- Written transactionally with source changes; processor leases and retries.
-- No pgvector here: vector index for chunk embeddings is
-- `20261127000003_v2_vector.sql` (1D.3). Never stores secrets.

CREATE TABLE IF NOT EXISTS public.indexing_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id TEXT NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  content_hash TEXT NOT NULL DEFAULT '',
  model_key TEXT NOT NULL DEFAULT 'none',
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  lease_until BIGINT,
  idempotency_key TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS indexing_jobs_idem_idx
  ON public.indexing_jobs (workspace_id, idempotency_key);
CREATE INDEX IF NOT EXISTS indexing_jobs_queue_idx
  ON public.indexing_jobs (workspace_id, status, created_at);

ALTER TABLE public.indexing_jobs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS indexing_jobs_member_select ON public.indexing_jobs;
CREATE POLICY indexing_jobs_member_select ON public.indexing_jobs
  FOR SELECT TO authenticated USING (public.is_workspace_member(workspace_id));

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.indexing_jobs FROM anon, authenticated;
GRANT SELECT ON public.indexing_jobs TO authenticated;

ALTER TABLE public.evidence_documents ADD COLUMN IF NOT EXISTS embedding_json JSONB;
ALTER TABLE public.evidence_documents ADD COLUMN IF NOT EXISTS model_key TEXT;
