import { useState, type FormEvent } from "react";
import { DISPLAY_NAME_MAX, ORGANISATION_NAME_MAX } from "@office/shared";
import { navigate, PATHS } from "../app/route.js";
import { authMode, useAuth } from "../auth/session.js";
import { EntryShell, FormError } from "./EntryShell.js";
import { DevAccountsNotice } from "./SignIn.js";

/** After signing up: name yourself and your organisation, then you're in the office as its owner. */
export function WelcomePage() {
  const me = useAuth((s) => s.me);
  const status = useAuth((s) => s.status);
  const error = useAuth((s) => s.error);
  const [displayName, setDisplayName] = useState(me?.displayName ?? "");
  const [organisation, setOrganisation] = useState("");
  if (authMode() !== "supabase") return <DevAccountsNotice />;
  const busy = status === "busy";

  function submit(event: FormEvent) {
    event.preventDefault();
    void useAuth.getState().createWorkspace(displayName.trim(), organisation.trim());
  }

  return (
    <EntryShell
      label="Set up your organisation"
      title="Set up your office"
      lead="You'll be its owner. Next, invite your team from the office."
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
        <label>
          Organisation name
          <input
            required
            autoComplete="organization"
            maxLength={ORGANISATION_NAME_MAX}
            value={organisation}
            onChange={(e) => setOrganisation(e.target.value)}
          />
        </label>
        <FormError message={error} />
        <button
          className="entry-button"
          type="submit"
          disabled={busy || !displayName.trim() || !organisation.trim()}
        >
          {busy ? "Creating…" : "Create office"}
        </button>
      </form>
      <p className="entry-alt">
        Joining a team instead? Open the invitation link you were sent.{" "}
        <button
          type="button"
          className="entry-link"
          onClick={() => void useAuth.getState().signOut().then((ok) => ok && navigate(PATHS.landing))}
        >
          Sign out
        </button>
      </p>
    </EntryShell>
  );
}
