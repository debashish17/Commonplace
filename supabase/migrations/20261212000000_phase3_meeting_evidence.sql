-- Phase 3 (V2-3A): evidence-backed meeting proposals.
-- Additive only: new nullable columns, no existing column or policy changes.
-- RLS on meetings/proposed_changes is unchanged (20261101000001_office_rls.sql):
-- workspace members may SELECT their workspace's rows; all writes stay in the server.

-- Replay-safe submissions: one meeting per (workspace, client request id).
ALTER TABLE public.meetings
  ADD COLUMN IF NOT EXISTS client_request_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS meetings_workspace_client_request_idx
  ON public.meetings (workspace_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

-- Grounded transcript evidence and review state for each proposal.
-- evidence: JSON array of {quote, start, end, speaker?} with exact
-- offsets into the meeting transcript (null for legacy fixture rows).
-- kind: suggestion | decision | commitment.
-- unresolved_fields / conflicts_with: JSON arrays of field names / change ids.
ALTER TABLE public.proposed_changes
  ADD COLUMN IF NOT EXISTS evidence JSONB,
  ADD COLUMN IF NOT EXISTS kind TEXT,
  ADD COLUMN IF NOT EXISTS unresolved_fields JSONB,
  ADD COLUMN IF NOT EXISTS conflicts_with JSONB;
