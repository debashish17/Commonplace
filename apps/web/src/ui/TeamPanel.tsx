import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ORGANISATION_NAME_MAX, type Team } from "@office/shared";
import { accountApi, inviteLink } from "../api/account.js";
import { PATHS } from "../app/route.js";
import { getAuthToken, useAuth } from "../auth/session.js";

const ROLE_LABEL = { owner: "Owner", admin: "Admin", member: "Member" } as const;

async function token(): Promise<string> {
  const value = await getAuthToken();
  if (!value) throw new Error("Your session has ended. Sign in again.");
  return value;
}

function messageOf(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "Something went wrong. Please try again.";
}

/** Owners and admins: a one-time link for one email address, copied by hand (no email is sent). */
function InviteForm({ onIssued }: { onIssued: () => void }) {
  const [email, setEmail] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const issued = await accountApi.invite(await token(), email.trim());
      setLink(inviteLink(issued.token));
      setCopied(false);
      onIssued();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  if (link) {
    return (
      <div className="pan-item">
        <p className="pan-item-title">Invitation for {email.trim()}</p>
        <p className="pan-sub">Send this link to them privately. It works once, for that address, for 7 days.</p>
        <div className="pan-chat-form">
          <input aria-label="Invitation link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
          <button
            type="button"
            className="pan-btn"
            onClick={() =>
              void navigator.clipboard?.writeText(link).then(
                () => setCopied(true),
                () => setError("Select the link and copy it."),
              )
            }
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        {error && <p className="pan-error" role="alert">{error}</p>}
        <button type="button" className="pan-btn" onClick={() => { setLink(null); setEmail(""); }}>
          Invite someone else
        </button>
      </div>
    );
  }
  return (
    <form className="pan-chat-form" aria-label="Invite a teammate" onSubmit={(e) => void submit(e)}>
      <input
        type="email"
        required
        aria-label="Teammate's email"
        placeholder="teammate@company.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <button type="submit" className="pan-btn pan-btn-primary" disabled={busy || !email.trim()}>
        {busy ? "Creating…" : "Invite"}
      </button>
      {error && <p className="pan-error" role="alert">{error}</p>}
    </form>
  );
}

function RenameForm({ current }: { current: string }) {
  const [name, setName] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const workspace = await accountApi.renameWorkspace(await token(), name.trim());
      const me = useAuth.getState().me;
      if (me) useAuth.setState({ me: { ...me, workspace } });
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="pan-chat-form" aria-label="Rename organisation" onSubmit={(e) => void submit(e)}>
      <input
        required
        aria-label="Organisation name"
        maxLength={ORGANISATION_NAME_MAX}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <button type="submit" className="pan-btn" disabled={busy || !name.trim() || name.trim() === current}>
        Rename
      </button>
      {error && <p className="pan-error" role="alert">{error}</p>}
    </form>
  );
}

/**
 * The Team tab (verified builds): who is in the organisation, and for owners and admins,
 * invitations and the organisation's name. Signing out lives here too.
 */
export default function TeamPanel() {
  const me = useAuth((s) => s.me);
  const [team, setTeam] = useState<Team | null>(null);
  const [error, setError] = useState<string | null>(null);
  const workspace = me?.workspace ?? null;
  const manager = workspace?.role === "owner" || workspace?.role === "admin";

  const load = useCallback(async () => {
    try {
      setTeam(await accountApi.team(await token()));
      setError(null);
    } catch (err) {
      setError(messageOf(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function signOut() {
    if (await useAuth.getState().signOut()) {
      // A full load, so no room connection or record from this account outlives it.
      window.location.assign(PATHS.landing);
    } else {
      setError(useAuth.getState().error);
    }
  }

  return (
    <section aria-label="Team">
      <p className="pan-item-title">{workspace?.name}</p>
      <p className="pan-sub">
        You are {me?.displayName} · {workspace ? ROLE_LABEL[workspace.role] : ""}
      </p>
      {error && <p className="pan-error" role="alert">{error}</p>}
      <h3 className="pan-sub">People</h3>
      {team ? (
        <ul className="pan-list">
          {team.members.map((member) => (
            <li key={member.userId} className="pan-item">
              <p className="pan-item-title">{member.displayName}</p>
              <p className="pan-sub">{ROLE_LABEL[member.role]}</p>
            </li>
          ))}
          {team.invites.map((invite) => (
            <li key={invite.email} className="pan-item">
              <p className="pan-item-title">{invite.email}</p>
              <p className="pan-sub">Invited · link expires {new Date(invite.expiresAt).toLocaleDateString()}</p>
            </li>
          ))}
        </ul>
      ) : (
        !error && <p className="pan-muted">Loading…</p>
      )}
      {manager && workspace && (
        <>
          <h3 className="pan-sub">Invite a teammate</h3>
          <InviteForm onIssued={() => void load()} />
          <h3 className="pan-sub">Organisation name</h3>
          <RenameForm current={workspace.name} />
        </>
      )}
      <button type="button" className="pan-btn" onClick={() => void signOut()}>
        Sign out
      </button>
    </section>
  );
}
