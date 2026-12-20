import { useState } from "react";
import { APP_PAGES, PATHS, type AppPageName } from "../app/route.js";
import { Link } from "../entry/Link.js";

export const PAGE_TITLE: Record<AppPageName, string> = {
  myday: "My day",
  approvals: "Approvals",
  customers: "Customers",
  notes: "Notes",
  team: "Team",
  profile: "Profile",
};

/** The pages of an organisation's office, in rail order. */
export const OFFICE_PAGES: readonly AppPageName[] = APP_PAGES;
/** The guest demo's pages: no team or profile (a guest has no account). */
export const DEMO_PAGES: readonly AppPageName[] = ["myday", "approvals", "customers", "notes"];

const RAIL_KEY = "commonplace.rail";

/** Whether the rail is collapsed to icons, kept in this browser. */
export function railCollapsedAtStart(): boolean {
  try {
    return localStorage.getItem(RAIL_KEY) === "collapsed";
  } catch {
    return false;
  }
}

/** Rail state: collapsed or not, remembered in this browser. */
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

const ICON: Record<AppPageName, string> = {
  myday: "M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M8 2v4 M16 2v4 M3 10h18",
  approvals: "M9 12l2 2 4-4 M21 12a9 9 0 1 1-18 0a9 9 0 0 1 18 0",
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

export interface RailProps {
  pages: readonly AppPageName[];
  /** The open panel; null: just the office. */
  current: AppPageName | null;
  /** Pages with addresses (an organisation's office): items are links. Else buttons. */
  linked: boolean;
  onOpen: (page: AppPageName | null) => void;
  collapsed: boolean;
  onToggle: () => void;
  /** Changes waiting for approval: a badge on Approvals. */
  pending: number;
}

/**
 * The rail (owner's pick, 2026-12-20, layout B): the right edge, square tiles with an icon
 * over a label, collapsible to icons. A tile opens its panel; the open panel's tile closes it,
 * back to the office (as do × and Escape).
 */
export default function AppNav({ pages, current, linked, onOpen, collapsed, onToggle, pending }: RailProps) {
  const item = (name: AppPageName, label: string) => {
    const on = current === name;
    const badge = name === "approvals" && pending > 0 ? pending : 0;
    const accessible = badge ? `${label}, ${badge} pending` : collapsed ? label : undefined;
    const body = (
      <>
        <Icon d={ICON[name]} />
        {badge > 0 && (
          <span className="app-nav-badge" aria-hidden="true">
            {badge}
          </span>
        )}
        {!collapsed && <span>{label}</span>}
      </>
    );
    const common = {
      className: on ? "app-nav-item on" : "app-nav-item",
      "aria-current": on ? ("page" as const) : undefined,
      "aria-label": accessible,
      title: collapsed ? label : undefined,
    };
    if (linked) {
      return (
        <Link key={name} href={on ? PATHS.office : PATHS[name]} {...common}>
          {body}
        </Link>
      );
    }
    return (
      <button key={name} type="button" onClick={() => onOpen(on ? null : name)} {...common}>
        {body}
      </button>
    );
  };
  return (
    <nav className={collapsed ? "app-nav collapsed" : "app-nav"} aria-label="App">
      {pages.map((page) => item(page, PAGE_TITLE[page]))}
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
