-- V2 Phase 1 completion (allocated by V2-1A): persisted expected revisions,
-- history snapshots, evidence tombstones, lease ownership and composite
-- endpoint constraints. Additive and idempotent; no operational values move.

ALTER TABLE public.proposed_changes ADD COLUMN IF NOT EXISTS expected_revision INTEGER;
ALTER TABLE public.audit_log ADD COLUMN IF NOT EXISTS revision INTEGER;

ALTER TABLE public.evidence_documents ADD COLUMN IF NOT EXISTS deleted BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS public.history_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id TEXT NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  values JSONB NOT NULL DEFAULT '{}'::jsonb,
  captured_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS history_snapshots_row_idx
  ON public.history_snapshots (workspace_id, table_name, row_id, revision);

ALTER TABLE public.history_snapshots ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS history_snapshots_member_select ON public.history_snapshots;
CREATE POLICY history_snapshots_member_select ON public.history_snapshots
  FOR SELECT TO authenticated USING (public.is_workspace_member(workspace_id));
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.history_snapshots FROM anon, authenticated;
GRANT SELECT ON public.history_snapshots TO authenticated;

ALTER TABLE public.indexing_jobs ADD COLUMN IF NOT EXISTS lease_owner TEXT;
ALTER TABLE public.indexing_jobs ADD COLUMN IF NOT EXISTS done_at BIGINT;
CREATE INDEX IF NOT EXISTS indexing_jobs_lease_idx
  ON public.indexing_jobs (workspace_id, status, lease_until);

-- Composite workspace endpoints so foreign project/account reads cannot resolve.
ALTER TABLE public.meetings ADD CONSTRAINT IF NOT EXISTS meetings_ws_id_key UNIQUE (workspace_id, id);
ALTER TABLE public.projects ADD CONSTRAINT IF NOT EXISTS projects_ws_id_key UNIQUE (workspace_id, id);
ALTER TABLE public.accounts ADD CONSTRAINT IF NOT EXISTS accounts_ws_id_key UNIQUE (workspace_id, id);
ALTER TABLE public.tasks ADD CONSTRAINT IF NOT EXISTS tasks_ws_id_key UNIQUE (workspace_id, id);
