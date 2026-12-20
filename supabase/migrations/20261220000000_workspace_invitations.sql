-- Team invitations. Server-only: no browser role may read recipient addresses, or mint or
-- redeem an invitation. Only the SHA-256 of the link's secret is stored, so a database
-- read never yields a usable link. Reissuing an invitation to the same address rotates it.
CREATE TABLE public.workspace_invitations (
  token_hash TEXT PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  workspace_id TEXT NOT NULL,
  invited_by TEXT NOT NULL,
  recipient_email TEXT NOT NULL CHECK (recipient_email = lower(recipient_email)),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- An inviter who leaves the workspace takes their open invitations with them.
  FOREIGN KEY (workspace_id, invited_by)
    REFERENCES public.memberships (workspace_id, user_id) ON DELETE CASCADE,
  UNIQUE (workspace_id, recipient_email)
);

ALTER TABLE public.workspace_invitations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.workspace_invitations FROM anon, authenticated;
