import { useCallback, useState } from "react";
import { navigate, PATHS } from "../app/route.js";
import { authMode, useAuth } from "../auth/session.js";
import LookEditor from "../office/LookEditor.js";

const ROLE_LABEL = { owner: "Owner", admin: "Admin", member: "Member" } as const;

/**
 * Your profile: who you are in the organisation, your avatar's look (previewed on the avatar
 * beside the page), and signing out. Without accounts (dev builds) the name is the browser's
 * own and is edited with the look.
 */
export default function ProfilePage() {
  const accounts = authMode() === "supabase";
  const me = useAuth((s) => s.me);
  const [error, setError] = useState<string | null>(null);
  const close = useCallback(() => navigate(PATHS.office), []);

  async function signOut() {
    if (await useAuth.getState().signOut()) {
      // A full load, so no room connection or record from this account outlives it.
      window.location.assign(PATHS.landing);
    } else {
      setError(useAuth.getState().error);
    }
  }

  return (
    <div className="app-profile">
      {accounts && me && (
        <section className="app-card" aria-label="Account">
          <p className="pan-item-title">{me.displayName}</p>
          {me.workspace && (
            <p className="pan-sub">
              {ROLE_LABEL[me.workspace.role]} · {me.workspace.name}
            </p>
          )}
        </section>
      )}
      <h2 className="app-section">Your look</h2>
      <LookEditor editName={!accounts} onClose={close} />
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
