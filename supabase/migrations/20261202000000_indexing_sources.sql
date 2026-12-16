-- V2 Phase 1 connected indexing repair (allocated by V2-1A): durable
-- processed-revision tracking for the indexing outbox. A source row is
-- written by the completing worker in the same step as the job finishes,
-- so a restart or a late worker can never lose track of what was
-- actually published. Monotonic (GREATEST); no operational values move.

CREATE TABLE IF NOT EXISTS public.indexing_sources (
  workspace_id TEXT NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  processed_revision INTEGER NOT NULL DEFAULT 1,
  processed_at BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, source_id)
);

ALTER TABLE public.indexing_sources ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS indexing_sources_member_select ON public.indexing_sources;
CREATE POLICY indexing_sources_member_select ON public.indexing_sources
  FOR SELECT TO authenticated USING (public.is_workspace_member(workspace_id));

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.indexing_sources FROM anon, authenticated;
GRANT SELECT ON public.indexing_sources TO authenticated;
