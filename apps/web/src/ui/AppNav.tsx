import { useState } from "react";
import { APP_PAGES, PATHS, type AppPageName, type RouteName } from "../app/route.js";
import { authMode, useAuth } from "../auth/session.js";
import { Link } from "../entry/Link.js";

export const PAGE_TITLE: Record<AppPageName, string> = {
  customers: "Customers",
  notes: "Notes",
  team: "Team",
  profile: "Profile",
};

/** The pages a build offers: Team needs accounts (dev-auth builds have no organisation). */
export function availablePages(): AppPageName[] {
  return APP_PAGES.filter((page) => page !== "team" || authMode() === "supabase");
}

const RAIL_KEY = "commonplace.rail";

/** Whether the rail is collapsed to icons, kept in this browser. */
export function railCollapsedAtStart(): boolean {
  try {
    return localStorage.getItem(RAIL_KEY) === "collapsed";
  } catch {
    return false;
  }
}

const ICON: Record<"office" | AppPageName, string> = {
  office: "M4 20V6l8-3 8 3v14 M9 20v-5h6v5 M8 9h.01 M12 9h.01 M16 9h.01",
  customers: "M5 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2 M3 13h18",
  notes: "M5 3h10l4 4v14H5z M15 3v4h4 M8 12h8 M8 16h6",
  team: "M3 20a6 6 0 0 1 12 0 M12 8a3 3 0 1 1-6 0a3 3 0 0 1 6 0 M19.5 9a2.5 2.5 0 1 1-5 0a2.5 2.5 0 0 1 5 0 M16 14a5 5 0 0 1 5 6",
  profile: "M16 8a4 4 0 1 1-8 0a4 4 0 0 1 8 0 M4 21a8 8 0 0 1 16 0",
};

function Icon({ d }: { d: string }) {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

/**
 * The app's navigation (owner's pick, 2026-12-20: layout B): a rail on the right edge with the
 * office and the pages inside it, icons over labels, collapsible to icons alone. Pages open
 * as a sheet just inside it, over the office, which stays connected underneath.
 */
export default function AppNav({ current, collapsed, onToggle }: { current: RouteName; collapsed: boolean; onToggle: () => void }) {
  const organisation = useAuth((s) => s.me?.workspace?.name) ?? "Office";
  const item = (name: "office" | AppPageName, label: string) => (
    <Link
      key={name}
      href={PATHS[name]}
      className={current === name ? "app-nav-item on" : "app-nav-item"}
      aria-current={current === name ? "page" : undefined}
      aria-label={collapsed ? label : undefined}
      title={collapsed ? label : undefined}
    >
      <Icon d={ICON[name]} />
      {!collapsed && <span>{label}</span>}
    </Link>
  );
  return (
    <nav className={collapsed ? "app-nav collapsed" : "app-nav"} aria-label="App">
      <span className="app-nav-org" title={organisation} aria-hidden="true">
        {organisation.trim().charAt(0).toUpperCase()}
      </span>
      {item("office", "Office")}
      {availablePages().map((page) => item(page, PAGE_TITLE[page]))}
      <button
        type="button"
        className="app-nav-toggle"
        aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
        aria-expanded={!collapsed}
        onClick={onToggle}
      >
        <Icon d={collapsed ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
      </button>
    </nav>
  );
}

/** Rail state for the panels: collapsed or not, remembered in this browser. */
export function useRail(): [boolean, () => void] {
  const [collapsed, setCollapsed] = useState(railCollapsedAtStart);
  const toggle = () =>
    setCollapsed((was) => {
      try {
        localStorage.setItem(RAIL_KEY, was ? "expanded" : "collapsed");
      } catch {
        // storage unavailable: remember for this visit only
      }
      return !was;
    });
  return [collapsed, toggle];
}
