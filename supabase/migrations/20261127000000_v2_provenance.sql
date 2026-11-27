-- V2-1B provenance migration (allocated by V2-1A, task 1B.1).
--
-- Adds stable audit/change linkage, per-record revisions and an explicit
-- history-coverage boundary. Every statement is additive and idempotent;
-- no operational values change when this runs. New tables/columns carry
-- workspace_id and RLS like every workspace table; no write policies.

ALTER TABLE public.audit_log
  ADD COLUMN IF NOT EXISTS change_id UUID REFERENCES public.proposed_changes (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS audit_log_change_idx ON public.audit_log (change_id);

ALTER TABLE public.milestones ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public.commitments ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS public.history_coverage (
  workspace_id TEXT PRIMARY KEY REFERENCES public.workspaces (id) ON DELETE CASCADE,
  reliable_from DATE NOT NULL,
  reliable_to DATE NOT NULL,
  gaps JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.history_coverage ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS history_coverage_member_select ON public.history_coverage;
CREATE POLICY history_coverage_member_select ON public.history_coverage
  FOR SELECT TO authenticated
  USING (public.is_workspace_member(workspace_id));

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.history_coverage FROM anon, authenticated;
GRANT SELECT ON public.history_coverage TO authenticated;

-- Seed the boundary conservatively: no legacy history is claimed.
INSERT INTO public.history_coverage (workspace_id, reliable_from, reliable_to, gaps)
SELECT id, CURRENT_DATE, CURRENT_DATE, '["legacy history before provenance migration is unknown"]'::jsonb
FROM public.workspaces
ON CONFLICT (workspace_id) DO NOTHING;
