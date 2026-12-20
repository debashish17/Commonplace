import { useEffect, useState, type FormEvent } from "react";
import { PATHS, signInPath } from "../app/route.js";
import {
  SEED_USERS,
  authMode,
  isLocalSupabaseUrl,
  supabaseUrl,
  useAuth,
} from "../auth/session.js";
import { EntryShell, FormError } from "./EntryShell.js";
import { Link } from "./Link.js";

type Mode = "login" | "signup";

const COPY: Record<Mode, { label: string; title: string; lead: string; submit: string }> = {
  login: {
    label: "Sign in",
    title: "Welcome back",
    lead: "Sign in to your organisation's office.",
    submit: "Sign in",
  },
  signup: {
    label: "Create account",
    title: "Create your office",
    lead: "Start with an account. You'll name your organisation next, then invite your team.",
    submit: "Create account",
  },
};

/**
 * The one sign-in form, for `/login`, `/signup` and an invitation. After it succeeds the
 * session's new status routes the person on (`app/flow.ts`); this component never decides
 * where to go. `confirmTo` is where the email confirmation link brings a new account back.
 */
export function SignInForm({
  mode,
  next,
  confirmTo,
  onSwitch,
}: {
  mode: Mode;
  next: string | null;
  confirmTo: string;
  /** Switches mode in place (the invite page); otherwise the link goes to the other page. */
  onSwitch?: (mode: Mode) => void;
}) {
  const status = useAuth((s) => s.status);
  const error = useAuth((s) => s.error);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const busy = status === "busy";
  const copy = COPY[mode];
  const other: Mode = mode === "login" ? "signup" : "login";
  const url = supabaseUrl();

  // A failure belongs to the form it happened on, not the next one opened.
  useEffect(() => {
    useAuth.setState({ error: null });
  }, [mode]);

  if (sentTo) {
    return (
      <div className="entry-note" role="status">
        We sent a confirmation link to <strong>{sentTo}</strong>. Open it on this device to continue.
      </div>
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const auth = useAuth.getState();
    if (mode === "login") {
      await auth.signInEmail(email.trim(), password);
    } else if ((await auth.signUp(email.trim(), password, confirmTo)) === "check-email") {
      setSentTo(email.trim());
    }
  }

  return (
    <>
      <form className="entry-form" aria-label={copy.label} onSubmit={(e) => void submit(e)}>
        <label>
          Email
          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label>
          Password
          <input
            type="password"
            required
            minLength={mode === "signup" ? 8 : undefined}
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <FormError message={error} />
        <button className="entry-button" type="submit" disabled={busy}>
          {busy ? "Please wait…" : copy.submit}
        </button>
      </form>
      <p className="entry-alt">
        {mode === "login" ? "New to Commonplace? " : "Already have an account? "}
        {onSwitch ? (
          <button type="button" className="entry-link" onClick={() => onSwitch(other)}>
            {COPY[other].submit}
          </button>
        ) : (
          <Link href={signInPath(other, next ?? undefined)}>{COPY[other].submit}</Link>
        )}
      </p>
      {url && isLocalSupabaseUrl(url) && (
        <div className="entry-seed" aria-label="Local demo accounts">
          {SEED_USERS.map((user) => (
            <button
              key={user.key}
              type="button"
              className="entry-button secondary"
              disabled={busy}
              onClick={() => void useAuth.getState().signInSeed(user.key)}
            >
              Join as {user.name}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/** Dev-auth builds have no accounts: say so, and offer the ways in that do exist. */
export function DevAccountsNotice() {
  return (
    <EntryShell label="Accounts unavailable" title="Accounts are off in this build">
      <p className="entry-lead">
        This build uses demo names instead of accounts. Organisations, sign-in and invitations need a
        build with verified sign-in (<code>VITE_AUTH_MODE=supabase</code>).
      </p>
      <div className="entry-row">
        <Link className="entry-button" href={PATHS.office}>
          Open the office
        </Link>
        <Link className="entry-button secondary" href={PATHS.demo}>
          Try the demo
        </Link>
      </div>
    </EntryShell>
  );
}

export function SignInPage({ mode, next }: { mode: Mode; next: string | null }) {
  if (authMode() !== "supabase") return <DevAccountsNotice />;
  const copy = COPY[mode];
  return (
    <EntryShell label={copy.label} title={copy.title} lead={copy.lead}>
      <SignInForm mode={mode} next={next} confirmTo={window.location.origin + PATHS.welcome} />
    </EntryShell>
  );
}
