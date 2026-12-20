import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { navigate, PATHS, type AppPageName } from "../app/route.js";
import { useRecords } from "../api/records.js";
import { authMode } from "../auth/session.js";
import { OPEN_APPROVALS_EVENT, type ApprovalsTarget } from "../calls/reviewAccess.js";
import { Link } from "../entry/Link.js";
import NotesPanel from "../notes/NotesPanel.js";
import AppNav, { PAGE_TITLE, useRail } from "./AppNav.js";
import ApprovalsPanel from "./ApprovalsPanel.js";
import CustomersPanel from "./CustomersPanel.js";
import MyDayPanel from "./MyDayPanel.js";
import Presence from "./Presence.js";
import TeamPanel from "./TeamPanel.js";

// The profile carries the look editor (and with it the 3D scene state): loaded when opened.
const ProfilePage = lazy(() => import("./ProfilePage.js"));

export interface SidePanelsProps {
  pages: readonly AppPageName[];
  /**
   * An organisation's office passes the page its address names (null: just the office); the
   * panels are then pages with addresses. The guest demo passes nothing and keeps the open
   * panel on screen only, starting on My day.
   */
  routed?: { current: AppPageName | null };
  /** The rail's collapsed state, when the caller lays other panels out around it. */
  rail?: [boolean, () => void];
}

/**
 * The right side of the app: the rail, and beside it one panel at a time (My day, Approvals,
 * Customers, Notes, Team, Profile), all the same size. Like the drawer it replaces, it turns
 * to Approvals when a meeting proposes changes (from the office or My day, never from another
 * page), back to My day once they are all handled, and on "Review proposed changes".
 */
export default function SidePanels({ pages, routed, rail }: SidePanelsProps) {
  const [local, setLocal] = useState<AppPageName | null>("myday");
  const current = routed ? routed.current : local;
  const own = useRail();
  const [collapsed, toggle] = rail ?? own;
  const [target, setTarget] = useState<ApprovalsTarget | null>(null);
  const pending = useRecords((s) => s.pending.length);
  const needsSetup = useRecords((s) => s.loaded && s.projects.length === 0);

  const open = useCallback(
    (page: AppPageName | null, replace = false) => {
      if (routed) navigate(page ? PATHS[page] : PATHS.office, { replace });
      else setLocal(page);
    },
    [routed],
  );

  // Approvals when changes arrive; My day once they are handled. Automatic moves replace the
  // address, so Back never lands on a panel the person did not open.
  const before = useRef(0);
  const here = useRef(current);
  here.current = current;
  useEffect(() => {
    const was = before.current;
    before.current = pending;
    if (was === 0 && pending > 0 && (here.current === null || here.current === "myday")) open("approvals", true);
    if (was > 0 && pending === 0 && here.current === "approvals") open("myday", true);
  }, [pending, open]);

  useEffect(() => {
    const review = (event: Event): void => {
      setTarget((event as CustomEvent<ApprovalsTarget | undefined>).detail ?? null);
      open("approvals");
    };
    window.addEventListener(OPEN_APPROVALS_EVENT, review);
    return () => window.removeEventListener(OPEN_APPROVALS_EVENT, review);
  }, [open]);

  useEffect(() => {
    if (!current || current === "profile") return; // the look editor closes the profile itself
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") open(null);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [current, open]);

  const accounts = authMode() === "supabase";
  const title = current === "approvals" && pending > 0 ? `Approvals (${pending})` : current ? PAGE_TITLE[current] : "";

  return (
    <>
      {current && (
        <aside className="pan-drawer" aria-label={PAGE_TITLE[current]}>
          <header className="pan-head">
            <h2>{title}</h2>
            <button type="button" className="pan-collapse" aria-label="Collapse panel" onClick={() => open(null)}>
              ×
            </button>
          </header>
          <div className="pan-body">
            {current === "myday" && (
              <>
                {needsSetup && (
                  <p className="pan-item" role="note">
                    Your office has no customers or projects yet.{" "}
                    {routed ? (
                      <Link href={PATHS.customers}>Set them up</Link>
                    ) : (
                      <button type="button" className="pan-link" onClick={() => open("customers")}>
                        Set them up
                      </button>
                    )}
                  </p>
                )}
                <MyDayPanel />
              </>
            )}
            {current === "approvals" && <ApprovalsPanel target={target} onClearTarget={() => setTarget(null)} />}
            {current === "customers" && <CustomersPanel onInvite={accounts && routed ? () => open("team") : undefined} />}
            {current === "notes" && <NotesPanel />}
            {current === "team" && (
              <>
                <Presence />
                {accounts && <TeamPanel />}
              </>
            )}
            {current === "profile" && (
              <Suspense fallback={<p className="pan-sub">Loading…</p>}>
                <ProfilePage onClose={() => open(null)} />
              </Suspense>
            )}
          </div>
        </aside>
      )}
      <AppNav
        pages={pages}
        current={current}
        linked={Boolean(routed)}
        onOpen={(page) => open(page)}
        collapsed={collapsed}
        onToggle={toggle}
        pending={pending}
      />
    </>
  );
}
