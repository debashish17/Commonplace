import { describe, expect, it } from "vitest";
import type { AuthStatus } from "../auth/session.js";
import { redirectFor } from "./flow.js";
import { parseRoute, safeNext, type RouteName } from "./route.js";

const route = (name: RouteName, next: string | null = null) => ({ name, next });
const go = (name: RouteName, status: AuthStatus, next: string | null = null) =>
  redirectFor(route(name, next), status, "supabase", "/app");

describe("parseRoute", () => {
  const at = (pathname: string, search = "") => parseRoute({ pathname, search }).name;

  it("names every product page", () => {
    expect(at("/")).toBe("landing");
    expect(at("/demo")).toBe("demo");
    expect(at("/login")).toBe("login");
    expect(at("/signup/")).toBe("signup");
    expect(at("/welcome")).toBe("welcome");
    expect(at("/invite")).toBe("invite");
    expect(at("/app")).toBe("office");
  });

  it("keeps old and developer office links working", () => {
    expect(at("/office")).toBe("office");
    expect(at("/", "?name=Maya&noao&noshadow")).toBe("office");
    expect(at("/", "?view=overview")).toBe("office");
    expect(at("/", "?utm_source=x")).toBe("landing");
  });

  it("names the pages inside the app", () => {
    expect(at("/app/customers")).toBe("customers");
    expect(at("/app/notes")).toBe("notes");
    expect(at("/app/team/")).toBe("team");
    expect(at("/app/profile")).toBe("profile");
    expect(at("/app/nope")).toBe("landing");
  });

  it("guards the pages inside the app like the office", () => {
    for (const page of ["customers", "notes", "team", "profile"] as const) {
      expect(redirectFor(route(page), "signed-out", "supabase", "/app/" + page)).toBe("/login?next=%2Fapp%2F" + page);
      expect(go(page, "needs-workspace")).toBe("/welcome");
      expect(go(page, "signed-in")).toBeNull();
    }
  });

  it("sends unknown paths to the landing page", () => {
    expect(at("/nope")).toBe("landing");
  });

  it("accepts only same-origin paths as next", () => {
    expect(parseRoute({ pathname: "/login", search: "?next=%2Fapp%3Fnoao" }).next).toBe("/app?noao");
    expect(safeNext("//evil.example")).toBeNull();
    expect(safeNext("https://evil.example")).toBeNull();
    expect(safeNext("/\\evil.example")).toBeNull();
    expect(safeNext(null)).toBeNull();
  });
});

describe("redirectFor (verified accounts)", () => {
  it("sends a signed-out visitor from the office to sign in, and back afterwards", () => {
    expect(go("office", "signed-out")).toBe("/login?next=%2Fapp");
    expect(go("office", "error")).toBe("/login?next=%2Fapp");
  });

  it("sends an account without an organisation to the welcome page", () => {
    expect(go("office", "needs-workspace")).toBe("/welcome");
    expect(go("login", "needs-workspace")).toBe("/welcome");
    expect(go("signup", "needs-workspace")).toBe("/welcome");
  });

  it("lets an invitee finish joining instead of creating an organisation", () => {
    expect(go("login", "needs-workspace", "/invite")).toBe("/invite");
  });

  it("takes members straight into the office, or to where they were going", () => {
    expect(go("login", "signed-in")).toBe("/app");
    expect(go("signup", "signed-in")).toBe("/app");
    expect(go("login", "signed-in", "/app?noao")).toBe("/app?noao");
    expect(go("welcome", "signed-in")).toBe("/app");
    expect(go("office", "signed-in")).toBeNull();
  });

  it("keeps the welcome page for people who are signed in only", () => {
    expect(go("welcome", "signed-out")).toBe("/signup");
    expect(go("welcome", "needs-workspace")).toBeNull();
  });

  it("never bounces while a session is loading or a request is in flight", () => {
    for (const name of ["office", "login", "signup", "welcome", "invite"] as RouteName[]) {
      expect(go(name, "loading")).toBeNull();
      expect(go(name, "busy")).toBeNull();
    }
  });

  it("leaves the public pages and invitations open in every state", () => {
    for (const status of ["signed-out", "needs-workspace", "signed-in", "error"] as AuthStatus[]) {
      expect(go("landing", status)).toBeNull();
      expect(go("demo", status)).toBeNull();
      expect(go("invite", status)).toBeNull();
    }
  });
});

describe("redirectFor (dev auth)", () => {
  it("never redirects: there are no accounts to route by", () => {
    for (const name of ["office", "login", "signup", "welcome", "invite"] as RouteName[]) {
      expect(redirectFor(route(name), "signed-out", "dev", "/app")).toBeNull();
    }
  });
});
