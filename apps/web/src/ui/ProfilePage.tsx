import { useEffect, useState, type FormEvent } from "react";
import { PATHS } from "../app/route.js";
import { accountEmail, changePassword, PASSWORD_MIN, renameMe } from "../auth/profile.js";
import { authMode, useAuth } from "../auth/session.js";
import LookEditor from "../office/LookEditor.js";
import { useMe } from "../office/me.js";

const ROLE_LABEL = { owner: "Owner", admin: "Admin", member: "Member" } as const;

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "")).toUpperCase() || "?";
}

/** Your name as the team sees it: shown, with Edit turning it into a field. */
function NameRow({ name }: { name: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const failed = await renameMe(draft);
    setBusy(false);
    setError(failed);
    if (!failed) setEditing(false);
  }
  if (!editing) {
    return (
      <div className="app-field-row">
        <span className="app-field-label">Name</span>
        <span className="app-field-value">{name}</span>
        <button type="button" className="pan-link" onClick={() => { setDraft(name); setEditing(true); }}>
          Edit
        </button>
      </div>
    );
  }
  return (
    <form className="app-field-form" onSubmit={(e) => void save(e)}>
      <label className="look-field">
        <span>Name</span>
        <input value={draft} maxLength={40} autoFocus onChange={(e) => setDraft(e.target.value)} />
      </label>
      {error && <p className="pan-error" role="alert">{error}</p>}
      <div className="app-form-actions">
        <button type="submit" className="pan-btn" disabled={busy || !draft.trim()}>Save</button>
        <button type="button" className="pan-link" onClick={() => setEditing(false)}>Cancel</button>
      </div>
    </form>
  );
}

function PasswordForm() {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  async function save(e: FormEvent) {
    e.preventDefault();
    if (password !== confirm) {
      setMessage({ ok: false, text: "The two passwords do not match." });
      return;
    }
    setBusy(true);
    const failed = await changePassword(password);
    setBusy(false);
    setMessage(failed ? { ok: false, text: failed } : { ok: true, text: "Password changed." });
    if (!failed) {
      setPassword("");
      setConfirm("");
      setOpen(false);
    }
  }
  return (
    <section className="app-card" aria-label="Security">
      <div className="app-field-row">
        <span className="app-field-label">Password</span>
        <span className="app-field-value">••••••••</span>
        {!open && (
          <button type="button" className="pan-link" onClick={() => { setMessage(null); setOpen(true); }}>
            Change
          </button>
        )}
      </div>
      {open && (
        <form className="app-field-form" onSubmit={(e) => void save(e)}>
          <label className="look-field">
            <span>New password</span>
            <input type="password" autoComplete="new-password" minLength={PASSWORD_MIN} value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <label className="look-field">
            <span>Repeat it</span>
            <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </label>
          <div className="app-form-actions">
            <button type="submit" className="pan-btn" disabled={busy || !password}>Save password</button>
            <button type="button" className="pan-link" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </form>
      )}
      {message && (
        <p className={message.ok ? "pan-muted" : "pan-error"} role={message.ok ? "status" : "alert"}>
          {message.text}
        </p>
      )}
    </section>
  );
}

/**
 * Your profile, like any app's account page: who you are (avatar, name, email, role and
 * organisation), your password, your avatar's look (previewed on the avatar beside the panel),
 * and signing out. Without accounts (dev builds) there is only the look, with the name in it.
 */
export default function ProfilePage({ onClose }: { onClose: () => void }) {
  const accounts = authMode() === "supabase";
  const me = useAuth((s) => s.me);
  const officeName = useMe((s) => s.name);
  const [email, setEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!accounts) return;
    let live = true;
    void accountEmail().then((found) => live && setEmail(found));
    return () => {
      live = false;
    };
  }, [accounts]);

  async function signOut() {
    if (await useAuth.getState().signOut()) {
      // A full load, so no room connection or record from this account outlives it.
      window.location.assign(PATHS.landing);
    } else {
      setError(useAuth.getState().error);
    }
  }

  const name = me?.displayName ?? officeName;
  return (
    <div className="app-profile">
      <section className="app-card app-identity" aria-label="Account">
        <span className="app-avatar" aria-hidden="true">{initials(name)}</span>
        <div>
          <p className="pan-item-title">{name}</p>
          {accounts && me?.workspace && (
            <p className="pan-sub">
              {ROLE_LABEL[me.workspace.role]} · {me.workspace.name}
            </p>
          )}
          {!accounts && <p className="pan-sub">Local session, no account</p>}
        </div>
      </section>

      {accounts && me && (
        <>
          <h2 className="app-section">Personal info</h2>
          <section className="app-card" aria-label="Personal info">
            <NameRow name={me.displayName} />
            <div className="app-field-row">
              <span className="app-field-label">Email</span>
              <span className="app-field-value">{email ?? "…"}</span>
            </div>
          </section>
          <h2 className="app-section">Security</h2>
          <PasswordForm />
        </>
      )}

      <h2 className="app-section">Your look</h2>
      <LookEditor editName={!accounts} onClose={onClose} />

      {accounts && (
        <>
          {error && (
            <p className="pan-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="pan-btn app-signout" onClick={() => void signOut()}>
            Sign out
          </button>
        </>
      )}
    </div>
  );
}
