import { useEffect, useState } from "react";
import { OPEN_APPROVALS_EVENT, type ApprovalsTarget } from "../calls/reviewAccess.js";
import { useRecords } from "../api/records.js";
import NotesPanel from "../notes/NotesPanel.js";
import ApprovalsPanel from "./ApprovalsPanel.js";
import CustomersPanel from "./CustomersPanel.js";
import MyDayPanel from "./MyDayPanel.js";
import TeamPanel from "./TeamPanel.js";
import { authMode } from "../auth/session.js";

type DrawerTab = "approvals" | "myday" | "customers" | "notes" | "team";

const TAB_TITLE: Record<Exclude<DrawerTab, "approvals">, string> = {
  myday: "My day",
  customers: "Customers",
  notes: "Notes",
  team: "Team",
};

/**
 * The right drawer (DESIGN_SPEC 9): My day, replaced by the approval drawer while
 * changes are pending (with a tab back to My day), plus the P6-0 Notes tab (P6-C) and, in
 * verified-account builds, the Team tab (people, invitations, sign out). The Customers tab
 * lists customers and projects; it opens first while the office has no project, as the setup
 * checklist. Collapsible.
 */
export default function RightDrawer() {
  const pending = useRecords((s) => s.pending);
  const [open, setOpen] = useState(true);
  const [tab, setTab] = useState<DrawerTab>(() => pending.length > 0 ? "approvals" : "myday");
  /** Saved meeting a review action targeted (V2-3B.3 lead correction). */
  const [target, setTarget] = useState<ApprovalsTarget | null>(null);
  const hasPending = pending.length > 0;
  // A new organisation lands on its setup checklist once its (empty) records have loaded.
  const needsSetup = useRecords((s) => s.loaded && s.projects.length === 0);
  useEffect(() => {
    if (needsSetup) setTab((current) => (current === "myday" ? "customers" : current));
  }, [needsSetup]);
  useEffect(() => {
    if (hasPending) setTab("approvals");
    else setTab((current) => current === "approvals" ? "myday" : current);
  }, [hasPending]);
  // Direct review access after a meeting ends (V2-3B.3): the call panel's
  // "Review proposed changes" opens the drawer on Approvals even when it
  // was collapsed or the meeting produced no pending proposals.
  useEffect(() => {
    const open = (event: Event): void => {
      setOpen(true);
      setTab("approvals");
      const detail = (event as CustomEvent<ApprovalsTarget | undefined>).detail;
      setTarget(detail ?? null);
    };
    window.addEventListener(OPEN_APPROVALS_EVENT, open);
    return () => window.removeEventListener(OPEN_APPROVALS_EVENT, open);
  }, []);
  const accounts = authMode() === "supabase";
  const showApprovals = tab === "approvals";
  const label = tab === "approvals" ? "Approvals" : TAB_TITLE[tab];
  const title = showApprovals && hasPending ? `Approvals (${pending.length})` : label;
  const tabButton = (id: Exclude<DrawerTab, "approvals">) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === id}
      className={tab === id ? "pan-tab on" : "pan-tab"}
      onClick={() => setTab(id)}
    >
      {TAB_TITLE[id]}
    </button>
  );

  if (!open) {
    return (
      <button
        type="button"
        className="pan-drawer-tab"
        aria-expanded="false"
        aria-label={hasPending ? `Open approvals, ${pending.length} pending` : "Open my day"}
        onClick={() => setOpen(true)}
      >
        {hasPending ? `Approvals (${pending.length})` : "My day"}
      </button>
    );
  }
  return (
    <aside className="pan-drawer" aria-label={label}>
      <header className="pan-head">
        <h2>{title}</h2>
        <button type="button" className="pan-collapse" aria-label="Collapse panel" onClick={() => setOpen(false)}>
          ×
        </button>
      </header>
      <div className="pan-tabs" role="tablist" aria-label="Right drawer">
        <button
          type="button"
          role="tab"
          aria-selected={showApprovals}
          className={showApprovals ? "pan-tab on" : "pan-tab"}
          onClick={() => setTab("approvals")}
        >
          {hasPending ? `Approvals (${pending.length})` : "Approvals"}
        </button>
        {tabButton("myday")}
        {tabButton("customers")}
        {tabButton("notes")}
        {accounts && tabButton("team")}
      </div>
      <div className="pan-body">
        {showApprovals ? (
          <ApprovalsPanel target={target} onClearTarget={() => setTarget(null)} />
        ) : tab === "customers" ? (
          <CustomersPanel onInvite={accounts ? () => setTab("team") : undefined} />
        ) : tab === "notes" ? (
          <NotesPanel />
        ) : tab === "team" && accounts ? (
          <TeamPanel />
        ) : (
          <MyDayPanel />
        )}
      </div>
    </aside>
  );
}
