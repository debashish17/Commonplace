-- V2 Phase 1 indexing lifecycle repair (allocated by V2-1A): claim
-- tokens, retry backoff and the durable per-source deletion fence.
-- Additive and idempotent; no operational values move.

ALTER TABLE public.indexing_jobs ADD COLUMN IF NOT EXISTS lease_token TEXT;
ALTER TABLE public.indexing_jobs ADD COLUMN IF NOT EXISTS next_attempt_at BIGINT;

CREATE INDEX IF NOT EXISTS indexing_jobs_backoff_idx
  ON public.indexing_jobs (workspace_id, status, next_attempt_at);

ALTER TABLE public.indexing_sources ADD COLUMN IF NOT EXISTS deleted BOOLEAN NOT NULL DEFAULT FALSE;
