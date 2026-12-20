// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useAuth } from "../auth/session.js";
import TeamPanel from "./TeamPanel.js";

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: { access_token: "jwt" } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
  }),
}));

const TEAM = {
  members: [
    { userId: "u1", displayName: "Ada", role: "owner" },
    { userId: "u2", displayName: "Bob", role: "member" },
  ],
  invites: [{ email: "eve@example.org", expiresAt: "2026-12-27T00:00:00.000Z" }],
};

let posted: unknown[];

beforeEach(() => {
  vi.stubEnv("VITE_AUTH_MODE", "supabase");
  vi.stubEnv("VITE_SUPABASE_URL", "https://xyz.supabase.co");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "anon");
  posted = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname;
    if (path === "/workspace/team") return new Response(JSON.stringify(TEAM));
    if (path === "/workspace/invites") {
      posted.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ token: "k".repeat(43), expiresAt: "2026-12-27T00:00:00.000Z" }), {
        status: 201,
      });
    }
    return new Response("{}", { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function as(role: "owner" | "member") {
  useAuth.setState({
    status: "signed-in",
    me: { userId: "u1", displayName: "Ada", workspace: { id: "w", name: "Acme", role } },
  });
}

describe("TeamPanel", () => {
  it("lists the team and lets an owner create an invitation link", async () => {
    as("owner");
    render(<TeamPanel />);
    expect(await screen.findByText("Bob")).toBeTruthy();
    expect(screen.getByText("eve@example.org")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Teammate's email"), { target: { value: "carol@example.org" } });
    fireEvent.click(screen.getByRole("button", { name: "Invite" }));
    const link = (await screen.findByLabelText("Invitation link")) as HTMLInputElement;
    expect(link.value).toBe(`${window.location.origin}/invite#token=${"k".repeat(43)}`);
    expect(posted).toEqual([{ email: "carol@example.org" }]);
  });

  it("shows members the team but no invitation or rename controls", async () => {
    as("member");
    render(<TeamPanel />);
    expect(await screen.findByText("Bob")).toBeTruthy();
    expect(screen.queryByLabelText("Teammate's email")).toBeNull();
    expect(screen.queryByRole("form", { name: "Rename organisation" })).toBeNull();
    // Signing out lives on the profile page (ProfilePage.test.tsx).
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
  });
});
