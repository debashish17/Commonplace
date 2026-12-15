-- V2-3B.2 durable live meeting transcripts (owner-approved 2026-12-15).
-- Additive only: new tables for live sessions/participants/tracks/ordered
-- final segments, one nullable column on meetings, and participant-scoped
-- RLS/read policies for live-origin rows. Draft (unsaved) speech is never
-- indexed: evidence_documents rows are created only by the existing
-- meeting-save indexing job, never from these tables directly.

-- One logical call session per (workspace, session id). The session id is
-- the server-issued `live:<uuid>` already used as the live-end key, so
-- committed replays keep working unchanged.
CREATE TABLE IF NOT EXISTS public.meeting_sessions (
  workspace_id TEXT NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  zone_id TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'active'
    CHECK (state IN ('active', 'drained', 'closed', 'expired')),
  started_at BIGINT NOT NULL,
  last_activity_at BIGINT NOT NULL,
  drained_at BIGINT,
  closed_at BIGINT,
  expires_at BIGINT NOT NULL,
  meeting_id UUID REFERENCES public.meetings (id) ON DELETE CASCADE,
  incomplete BOOLEAN NOT NULL DEFAULT FALSE,
  segment_count INTEGER NOT NULL DEFAULT 0,
  overflow_count INTEGER NOT NULL DEFAULT 0,
  gap_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, session_id)
);
CREATE INDEX IF NOT EXISTS meeting_sessions_zone_idx
  ON public.meeting_sessions (workspace_id, zone_id, state);
CREATE INDEX IF NOT EXISTS meeting_sessions_sweep_idx
  ON public.meeting_sessions (workspace_id, state, last_activity_at);
CREATE INDEX IF NOT EXISTS meeting_sessions_meeting_idx
  ON public.meeting_sessions (meeting_id);
-- At most one active session per workspace zone; rotation/drain frees the slot.
CREATE UNIQUE INDEX IF NOT EXISTS meeting_sessions_one_active_idx
  ON public.meeting_sessions (workspace_id, zone_id)
  WHERE state = 'active';

-- Authenticated participants of a session (bound at token issuance,
-- session adoption, or their first scoped caption from the office room).
CREATE TABLE IF NOT EXISTS public.meeting_session_participants (
  workspace_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  bound_at BIGINT NOT NULL,
  last_seen_at BIGINT NOT NULL,
  PRIMARY KEY (workspace_id, session_id, user_id),
  FOREIGN KEY (workspace_id, session_id)
    REFERENCES public.meeting_sessions (workspace_id, session_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS meeting_session_participants_user_idx
  ON public.meeting_session_participants (workspace_id, user_id);

-- Track bindings: one authenticated user per (session, track). A track id
-- is a consistency binding only — never proof of LiveKit media origin.
CREATE TABLE IF NOT EXISTS public.meeting_session_tracks (
  workspace_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  track_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  bound_at BIGINT NOT NULL,
  last_seen_at BIGINT NOT NULL,
  PRIMARY KEY (workspace_id, session_id, track_id),
  FOREIGN KEY (workspace_id, session_id)
    REFERENCES public.meeting_sessions (workspace_id, session_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS meeting_session_tracks_user_idx
  ON public.meeting_session_tracks (workspace_id, session_id, user_id);

-- Explicit admissions (lead correction): live delivery and caption
-- acceptance require an admission bound to the current connection.
-- Movement into a room, knowledge of the session id, or a first
-- caption never creates one. Revoked on leave/close; participant
-- history (above) persists independently for saved-record reads.
CREATE TABLE IF NOT EXISTS public.meeting_session_admissions (
  workspace_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  zone_id TEXT NOT NULL,
  admitted_at BIGINT NOT NULL,
  revoked_at BIGINT,
  PRIMARY KEY (workspace_id, session_id, connection_id),
  FOREIGN KEY (workspace_id, session_id)
    REFERENCES public.meeting_sessions (workspace_id, session_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS meeting_session_admissions_conn_idx
  ON public.meeting_session_admissions (workspace_id, connection_id);
CREATE INDEX IF NOT EXISTS meeting_session_admissions_user_idx
  ON public.meeting_session_admissions (workspace_id, session_id, user_id);

-- Ordered final segments, committed before acknowledgement. Identity is
-- (session, segment) with a per-(session, server_seq) order and a
-- per-(session, track, client_seq) sender sequence; conflicting reuse of
-- any of them is rejected by the server transaction, duplicates ack.
CREATE TABLE IF NOT EXISTS public.meeting_transcript_segments (
  workspace_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  segment_id TEXT NOT NULL,
  track_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  client_seq INTEGER NOT NULL,
  server_seq INTEGER NOT NULL,
  text TEXT NOT NULL,
  client_ts BIGINT NOT NULL,
  server_ts BIGINT NOT NULL,
  start_ms BIGINT,
  end_ms BIGINT,
  gap_before BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (workspace_id, session_id, segment_id),
  UNIQUE (workspace_id, session_id, server_seq),
  UNIQUE (workspace_id, session_id, track_id, client_seq),
  FOREIGN KEY (workspace_id, session_id)
    REFERENCES public.meeting_sessions (workspace_id, session_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS meeting_transcript_segments_order_idx
  ON public.meeting_transcript_segments (workspace_id, session_id, server_seq);

-- A saved meeting remembers the live session it came from (null for
-- fixture/paste/legacy meetings, whose access rules stay unchanged).
ALTER TABLE public.meetings
  ADD COLUMN IF NOT EXISTS live_session_id TEXT;
CREATE INDEX IF NOT EXISTS meetings_live_session_idx
  ON public.meetings (workspace_id, live_session_id)
  WHERE live_session_id IS NOT NULL;

-- Participant-only reads for live rows: a same-workspace non-participant
-- gets nothing through direct database reads. Helpers/object scans run
-- as the table owner (the server connection) after its own checks.
ALTER TABLE public.meeting_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_session_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_session_tracks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_session_admissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_transcript_segments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS meeting_session_admissions_self_select ON public.meeting_session_admissions;
CREATE POLICY meeting_session_admissions_self_select ON public.meeting_session_admissions
  FOR SELECT TO authenticated
  USING (user_id = public.request_user_id() AND public.is_workspace_member(workspace_id));

DROP POLICY IF EXISTS meeting_sessions_participant_select ON public.meeting_sessions;
DROP POLICY IF EXISTS meeting_session_participants_self_select ON public.meeting_session_participants;
DROP POLICY IF EXISTS meeting_session_tracks_self_select ON public.meeting_session_tracks;
DROP POLICY IF EXISTS meeting_transcript_segments_participant_select ON public.meeting_transcript_segments;

CREATE POLICY meeting_sessions_participant_select ON public.meeting_sessions
  FOR SELECT TO authenticated
  USING (
    public.is_workspace_member(workspace_id)
    AND EXISTS (
      SELECT 1 FROM public.meeting_session_participants p
      WHERE p.workspace_id = meeting_sessions.workspace_id
        AND p.session_id = meeting_sessions.session_id
        AND p.user_id = public.request_user_id()
    )
  );
CREATE POLICY meeting_session_participants_self_select ON public.meeting_session_participants
  FOR SELECT TO authenticated
  USING (user_id = public.request_user_id() AND public.is_workspace_member(workspace_id));
CREATE POLICY meeting_session_tracks_self_select ON public.meeting_session_tracks
  FOR SELECT TO authenticated
  USING (user_id = public.request_user_id() AND public.is_workspace_member(workspace_id));
CREATE POLICY meeting_transcript_segments_participant_select ON public.meeting_transcript_segments
  FOR SELECT TO authenticated
  USING (
    public.is_workspace_member(workspace_id)
    AND EXISTS (
      SELECT 1 FROM public.meeting_session_participants p
      WHERE p.workspace_id = meeting_transcript_segments.workspace_id
        AND p.session_id = meeting_transcript_segments.session_id
        AND p.user_id = public.request_user_id()
    )
  );

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.meeting_session_admissions FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.meeting_sessions FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.meeting_session_participants FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.meeting_session_tracks FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.meeting_transcript_segments FROM anon, authenticated;
GRANT SELECT ON public.meeting_session_admissions TO authenticated;
GRANT SELECT ON public.meeting_sessions TO authenticated;
GRANT SELECT ON public.meeting_session_participants TO authenticated;
GRANT SELECT ON public.meeting_session_tracks TO authenticated;
GRANT SELECT ON public.meeting_transcript_segments TO authenticated;

-- Meetings from live sessions: participants only (direct reads included).
-- Fixture/paste/legacy meetings keep the exact pre-existing member read.
DROP POLICY IF EXISTS meetings_member_select ON public.meetings;
CREATE POLICY meetings_member_select ON public.meetings
  FOR SELECT TO authenticated
  USING (
    CASE
      WHEN live_session_id IS NULL THEN public.is_workspace_member(workspace_id)
      ELSE public.is_workspace_member(workspace_id)
        AND EXISTS (
          SELECT 1 FROM public.meeting_session_participants p
          WHERE p.workspace_id = meetings.workspace_id
            AND p.session_id = meetings.live_session_id
            AND p.user_id = public.request_user_id()
        )
    END
  );

-- Evidence derived from a live-origin meeting is participant-only too;
-- all other evidence keeps the workspace-member read. The helper runs
-- as the owner (SECURITY DEFINER): a plain policy subquery against
-- meetings would itself be filtered by the meetings policy above and
-- fall back to the workspace read for non-participants.
CREATE OR REPLACE FUNCTION public.live_meeting_participant(ws_id TEXT, meeting_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN m.live_session_id IS NULL THEN public.is_workspace_member(ws_id)
    ELSE public.is_workspace_member(ws_id)
      AND EXISTS (
        SELECT 1 FROM public.meeting_session_participants p
        WHERE p.workspace_id = ws_id
          AND p.session_id = m.live_session_id
          AND p.user_id = public.request_user_id()
      )
  END
  FROM public.meetings m
  WHERE m.workspace_id = ws_id AND m.id = meeting_id
$$;

-- Fail closed for meeting evidence whose meeting row is gone: the
-- helper returns NULL (no row) and a NULL policy conjunct denies the
-- row. Valid non-live meetings keep the member read above; deleted
-- meetings have their derived rows purged by the trigger below, so a
-- missing source is never a legitimate readable state.
DROP POLICY IF EXISTS evidence_documents_member_select ON public.evidence_documents;
CREATE POLICY evidence_documents_member_select ON public.evidence_documents
  FOR SELECT TO authenticated
  USING (
    CASE
      WHEN source_type <> 'meeting' THEN public.is_workspace_member(workspace_id)
      ELSE public.live_meeting_participant(workspace_id, source_id)
    END
  );

-- Atomic derived-data retirement on meeting deletion: purge the
-- meeting's evidence text and queue rows, and fence the indexing
-- source so no late worker can resurrect them (the existing
-- `indexing_sources.deleted` tombstone checked by pgWriteEvidence).
-- Takes the same per-source advisory lock as evidence publication, so
-- a racing publish either lands before the purge (and is deleted) or
-- observes the fence (and writes nothing). Runs in the deleting
-- transaction: the purge and the meeting delete commit together.
CREATE OR REPLACE FUNCTION public.purge_meeting_derived() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(OLD.workspace_id || ':' || OLD.id::text));
  DELETE FROM public.evidence_documents
  WHERE workspace_id = OLD.workspace_id AND source_type = 'meeting' AND source_id = OLD.id;
  DELETE FROM public.indexing_jobs
  WHERE workspace_id = OLD.workspace_id AND source_type = 'meeting' AND source_id = OLD.id::text;
  BEGIN
    INSERT INTO public.indexing_sources (workspace_id, source_id, processed_revision, processed_at, deleted)
    VALUES (
      OLD.workspace_id,
      OLD.id::text,
      0,
      (extract(epoch from clock_timestamp()) * 1000)::bigint,
      TRUE
    )
    ON CONFLICT (workspace_id, source_id) DO UPDATE
      SET deleted = TRUE, processed_at = EXCLUDED.processed_at;
  EXCEPTION WHEN foreign_key_violation THEN
    -- Workspace-cascade deletion: the workspace (and with it every
    -- indexing_sources row) is already going away; never block the
    -- delete for a fence that cannot outlive its workspace.
    NULL;
  END;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS meetings_purge_derived_trg ON public.meetings;
CREATE TRIGGER meetings_purge_derived_trg
  BEFORE DELETE ON public.meetings
  FOR EACH ROW EXECUTE FUNCTION public.purge_meeting_derived();

-- Proposal evidence quotes are transcript excerpts: for live-origin
-- meetings they follow the same participant+member rule (via the
-- owner-run helper, so the meetings policy cannot hide the source row
-- and fall back). Non-live meetings keep the member read.
DROP POLICY IF EXISTS proposed_changes_member_select ON public.proposed_changes;
CREATE POLICY proposed_changes_member_select ON public.proposed_changes
  FOR SELECT TO authenticated
  USING (
    COALESCE(public.live_meeting_participant(workspace_id, meeting_id), FALSE)
  );
