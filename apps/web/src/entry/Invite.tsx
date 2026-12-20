import { useEffect, useState, type FormEvent } from "react";
import { DISPLAY_NAME_MAX, InviteToken } from "@office/shared";
import { navigate, PATHS } from "../app/route.js";
import { authMode, pendingInvite, useAuth } from "../auth/session.js";
import { EntryShell, FormError } from "./EntryShell.js";
import { DevAccountsNotice, SignInForm } from "./SignIn.js";
import { Link } from "./Link.js";

/**
 * Reads the invitation secret from the URL fragment once, keeps it for the email-confirmation
 * round trip, and removes it from the address bar so it does not linger in history or
 * screenshots. The fragment never reaches a server.
 */
function takeInviteToken(): string | null {
  const fromLink = new URLSearchParams(window.location.hash.slice(1)).get("token");
  if (fromLink && InviteToken.safeParse(fromLink).success) {
    pendingInvite.set(fromLink);
    window.history.replaceState(null, "", PATHS.invite);
    return fromLink;
  }
  return pendingInvite.get();
}

/** `/invite`: sign in or create an account with the invited email, choose a name, join. */
export function InvitePage() {
  const [token] = useState(takeInviteToken);
  const status = useAuth((s) => s.status);
  const me = useAuth((s) => s.me);
  const error = useAuth((s) => s.error);
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [displayName, setDisplayName] = useState("");

  // Suggest the account's name once, when it loads; never again, or clearing the field to type
  // another name would bring the suggestion straight back.
  const suggested = me?.displayName ?? "";
  useEffect(() => {
    if (suggested) setDisplayName((current) => current || suggested);
  }, [suggested]);

  if (authMode() !== "supabase") return <DevAccountsNotice />;

  if (!token) {
    return (
      <EntryShell label="Team invitation" title="This link is incomplete">
        <p className="entry-lead">Open the full link your teammate sent you, or ask them for a new one.</p>
        <Link href={PATHS.login}>Sign in instead</Link>
      </EntryShell>
    );
  }

  if (status === "loading") {
    return <EntryShell label="Team invitation" title="Join your team">{null}</EntryShell>;
  }

  if (status === "signed-in" && me?.workspace) {
    return (
      <EntryShell label="Team invitation" title="You're already in an organisation">
        <p className="entry-lead">
          This account belongs to <strong>{me.workspace.name}</strong>. An account can be in one
          organisation, so sign in with the invited email address to join the other team.
        </p>
        <div className="entry-row">
          <Link className="entry-button" href={PATHS.office}>
            Open my office
          </Link>
          <button
            type="button"
            className="entry-button secondary"
            onClick={() => void useAuth.getState().signOut()}
          >
            Sign out
          </button>
        </div>
      </EntryShell>
    );
  }

  if (status === "needs-workspace" || (status === "busy" && me)) {
    const busy = status === "busy";
    const submit = (event: FormEvent) => {
      event.preventDefault();
      void useAuth
        .getState()
        .acceptInvite(token, displayName.trim())
        .then(() => {
          if (useAuth.getState().status === "signed-in") navigate(PATHS.office, { replace: true });
        });
    };
    return (
      <EntryShell
        label="Team invitation"
        title="Join your team"
        lead="Choose the name your teammates will see in the office."
      >
        <form className="entry-form" onSubmit={submit}>
          <label>
            Your name
            <input
              required
              autoComplete="name"
              maxLength={DISPLAY_NAME_MAX}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </label>
          <FormError message={error} />
          <button className="entry-button" type="submit" disabled={busy || !displayName.trim()}>
            {busy ? "Joining…" : "Join the office"}
          </button>
        </form>
        <p className="entry-alt">
          Signed in as the wrong account?{" "}
          <button type="button" className="entry-link" onClick={() => void useAuth.getState().signOut()}>
            Sign out
          </button>
        </p>
      </EntryShell>
    );
  }

  return (
    <EntryShell
      label="Team invitation"
      title="Join your team"
      lead="Use the email address your invitation was sent to."
    >
      <SignInForm
        mode={mode}
        next={PATHS.invite}
        confirmTo={window.location.origin + PATHS.invite}
        onSwitch={setMode}
      />
    </EntryShell>
  );
}
