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
-- PostgreSQL has no ADD CONSTRAINT IF NOT EXISTS form. Check the catalog
-- explicitly so this additive migration remains safe to replay.
DO $$
DECLARE
  target_table TEXT;
  constraint_name TEXT;
BEGIN
  FOREACH target_table IN ARRAY ARRAY['meetings', 'projects', 'accounts', 'tasks']
  LOOP
    constraint_name := target_table || '_ws_id_key';
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = constraint_name
        AND conrelid = format('public.%I', target_table)::regclass
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I UNIQUE (workspace_id, id)',
        target_table, constraint_name);
    END IF;
  END LOOP;
END;
$$;
