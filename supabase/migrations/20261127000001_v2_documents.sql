-- V2-1C evidence documents and authorised links (allocated by V2-1A).
--
-- Derived data only: operational tables stay the source of truth.
-- Private notes are never indexed here (no note rows by design).

CREATE TABLE IF NOT EXISTS public.evidence_documents (
  id TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
  source_type TEXT NOT NULL,
  source_id UUID NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  authority TEXT NOT NULL DEFAULT 'statement',
  text TEXT NOT NULL,
  speaker TEXT,
  start_offset INTEGER NOT NULL DEFAULT 0,
  end_offset INTEGER NOT NULL DEFAULT 0,
  occurred_at BIGINT,
  content_hash TEXT NOT NULL DEFAULT '',
  tsv TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(text, '') || ' ' || coalesce(speaker, ''))
  ) STORED,
  PRIMARY KEY (id, workspace_id)
);
CREATE INDEX IF NOT EXISTS evidence_documents_ws_idx ON public.evidence_documents (workspace_id);
CREATE INDEX IF NOT EXISTS evidence_documents_fts_idx ON public.evidence_documents
  USING GIN (tsv);

CREATE TABLE IF NOT EXISTS public.entity_links (
  workspace_id TEXT NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
  meeting_id UUID NOT NULL REFERENCES public.meetings (id) ON DELETE CASCADE,
  entity_kind TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  confidence TEXT NOT NULL DEFAULT 'explicit',
  source TEXT NOT NULL DEFAULT 'record-link',
  PRIMARY KEY (workspace_id, meeting_id, entity_kind, entity_id)
);
CREATE INDEX IF NOT EXISTS entity_links_meeting_idx ON public.entity_links (meeting_id);

ALTER TABLE public.evidence_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.entity_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS evidence_documents_member_select ON public.evidence_documents;
DROP POLICY IF EXISTS entity_links_member_select ON public.entity_links;
CREATE POLICY evidence_documents_member_select ON public.evidence_documents
  FOR SELECT TO authenticated USING (public.is_workspace_member(workspace_id));
CREATE POLICY entity_links_member_select ON public.entity_links
  FOR SELECT TO authenticated USING (public.is_workspace_member(workspace_id));

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.evidence_documents FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.entity_links FROM anon, authenticated;
GRANT SELECT ON public.evidence_documents TO authenticated;
GRANT SELECT ON public.entity_links TO authenticated;
