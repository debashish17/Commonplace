import type { AuthMode, AuthStatus } from "../auth/session.js";
import { PATHS, signInPath, type Route } from "./route.js";

/**
 * The user flow in one place: given the page asked for and where the person stands, where
 * they belong instead (null: stay). Pure, so every route x status pair is unit-tested.
 *
 * Verified-account builds (`supabase`):
 *   office and its pages (my day, approvals, customers, notes, team, profile)
 *            -> signed out: sign in, then come back; no organisation yet: welcome
 *   login    -> already in an organisation: the office (or `next`); no organisation: welcome
 *   signup   -> same as login
 *   welcome  -> signed out: sign up; already in an organisation: the office
 *   invite   -> never redirected: the page itself handles every state
 *   landing, demo -> open to everyone
 *
 * Dev-auth builds have no accounts: the office opens with a dev name, and the account pages
 * explain that accounts need a verified-sign-in build.
 *
 * `loading` and `busy` never redirect: the page waits for the answer instead of bouncing.
 */
export function redirectFor(route: Route, status: AuthStatus, mode: AuthMode, here: string): string | null {
  if (mode !== "supabase" || status === "loading" || status === "busy") return null;
  const inOrganisation = status === "signed-in";
  const needsWorkspace = status === "needs-workspace";
  const signedOut = status === "signed-out" || status === "error";

  switch (route.name) {
    case "office":
    case "myday":
    case "approvals":
    case "customers":
    case "notes":
    case "team":
    case "profile":
      if (signedOut) return signInPath("login", here);
      if (needsWorkspace) return PATHS.welcome;
      return null;
    case "login":
    case "signup":
      if (inOrganisation) return route.next ?? PATHS.office;
      if (needsWorkspace) return route.next === PATHS.invite ? PATHS.invite : PATHS.welcome;
      return null;
    case "welcome":
      if (signedOut) return PATHS.signup;
      if (inOrganisation) return PATHS.office;
      return null;
    case "invite":
    case "landing":
    case "demo":
      return null;
  }
}
