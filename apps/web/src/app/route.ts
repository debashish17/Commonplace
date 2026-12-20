import { useSyncExternalStore } from "react";

/**
 * The app's pages. One table, so every path the product answers is listed here and nowhere
 * else (no `pathname ===` checks scattered through components).
 *
 *   /          landing         the public front page
 *   /demo      demo            the sample office, no account needed
 *   /login     login           sign in
 *   /signup    signup          create an account
 *   /welcome   welcome         name your organisation (signed in, no workspace yet)
 *   /invite    invite          accept a team invitation (secret in the URL fragment)
 *   /app       office          your organisation's office
 *   /app/my-day     myday      your day                  } pages inside the app: a panel beside
 *   /app/approvals  approvals  proposed record changes   } the rail, over the office, which
 *   /app/customers  customers  customers and projects   } stays connected underneath (AppPage)
 *   /app/notes      notes      your personal notes       }
 *   /app/team       team       who is in, members        }
 *   /app/profile    profile    your account and look     }
 *
 * `/office` is the old office address and redirects to `/app`. The office's developer links
 * (`/?name=Maya`, `/?view=overview`, `&noao`...) still open the office, so screenshots and the
 * e2e suite keep working; in a verified-account build they open the same signed-in office.
 */
export type RouteName =
  | "landing"
  | "demo"
  | "login"
  | "signup"
  | "welcome"
  | "invite"
  | "office"
  | AppPageName;

/** The pages inside the app, in navigation order. */
export const APP_PAGES = ["myday", "approvals", "customers", "notes", "team", "profile"] as const;
export type AppPageName = (typeof APP_PAGES)[number];

/** The office or one of the pages inside it: the routes only an organisation's members see. */
export function isAppRoute(name: RouteName): name is "office" | AppPageName {
  return name === "office" || (APP_PAGES as readonly string[]).includes(name);
}

export const PATHS: Record<RouteName, string> = {
  landing: "/",
  demo: "/demo",
  login: "/login",
  signup: "/signup",
  welcome: "/welcome",
  invite: "/invite",
  office: "/app",
  myday: "/app/my-day",
  approvals: "/app/approvals",
  customers: "/app/customers",
  notes: "/app/notes",
  team: "/app/team",
  profile: "/app/profile",
};

const REDIRECTS: Record<string, string> = { "/office": PATHS.office };

/** Query parameters that ask for the office itself (developer and screenshot links). */
const OFFICE_PARAMS = ["name", "view", "noao", "noshadow", "layout"];

export interface Route {
  name: RouteName;
  /** `?next=` on sign-in pages: where to go afterwards (same-origin paths only). */
  next: string | null;
}

function trimSlash(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

/** Only an absolute same-origin path may be a `next` target: never `//host` or a scheme. */
export function safeNext(value: string | null): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  return value;
}

export function parseRoute(location: Pick<Location, "pathname" | "search">): Route {
  const path = trimSlash(location.pathname);
  const query = new URLSearchParams(location.search);
  const next = safeNext(query.get("next"));
  const named = (Object.keys(PATHS) as RouteName[]).find((name) => PATHS[name] === path);
  if (named === "landing" && OFFICE_PARAMS.some((param) => query.has(param))) {
    return { name: "office", next };
  }
  return { name: named ?? (REDIRECTS[path] ? "office" : "landing"), next };
}

const listeners = new Set<() => void>();
let current = typeof window === "undefined" ? null : parseRoute(window.location);

function changed(): void {
  current = parseRoute(window.location);
  for (const listener of listeners) listener();
}

if (typeof window !== "undefined") {
  window.addEventListener("popstate", changed);
  const path = trimSlash(window.location.pathname);
  if (REDIRECTS[path]) {
    window.history.replaceState(null, "", REDIRECTS[path] + window.location.search + window.location.hash);
    current = parseRoute(window.location);
  }
}

/** Client-side navigation. `replace` keeps redirects out of the back button's history. */
export function navigate(to: string, { replace = false }: { replace?: boolean } = {}): void {
  if (replace) window.history.replaceState(null, "", to);
  else window.history.pushState(null, "", to);
  changed();
}

/** A sign-in page that returns to `next` afterwards. */
export function signInPath(name: "login" | "signup", next?: string): string {
  return next ? `${PATHS[name]}?next=${encodeURIComponent(next)}` : PATHS[name];
}

export function useRoute(): Route {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current ?? parseRoute(window.location),
  );
}

/** Re-reads the address (tests that rewrite `window.location` between renders). */
export function syncRoute(): void {
  changed();
}
