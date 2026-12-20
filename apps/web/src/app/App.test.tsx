// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import App from "../App.js";
import { pendingInvite, resetAuth, useAuth } from "../auth/session.js";
import { useMe } from "../office/me.js";
import { syncRoute } from "./route.js";

/**
 * The user flow end to end in the browser bundle: routes, the session state machine and the
 * account API, with Supabase Auth and the server faked at their edges. The 3D office is
 * replaced by a marker; the office's own suites cover it.
 */

vi.mock("../office/OfficeScene", () => ({ default: () => <p>office here</p> }));

interface FakeSession {
  access_token: string;
  user: { email: string };
}
type Result = { data: { session: FakeSession | null }; error: Error | null };

interface FakeAuth {
  getSession(): Promise<Result>;
  signInWithPassword(args: unknown): Promise<Result>;
  signUp(args: unknown): Promise<Result>;
  signOut(args: unknown): Promise<{ error: Error | null }>;
  onAuthStateChange(cb: unknown): { data: { subscription: { unsubscribe(): void } } };
}

const { fakeAuth, createdWith } = vi.hoisted(() => ({
  fakeAuth: {
    getSession: async () => ({ data: { session: null }, error: null }),
    signInWithPassword: async () => ({ data: { session: null }, error: null }),
    signUp: async () => ({ data: { session: null }, error: null }),
    signOut: async () => ({ error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  } as FakeAuth,
  createdWith: [] as { url: string; key: string }[],
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: (url: string, key: string) => {
    createdWith.push({ url, key });
    return { auth: fakeAuth };
  },
}));

const LOCAL_URL = "http://127.0.0.1:54321";
const session = (email: string, token = "jwt"): FakeSession => ({ access_token: token, user: { email } });
const MEMBER = { userId: "u1", displayName: "Maya", workspace: { id: "w1", name: "Northwind", role: "owner" } };
const NEWCOMER = { userId: "u2", displayName: "sam", workspace: null };

/** The server: `GET /me` answers `me`; other account calls are recorded and answered. */
let me: unknown;
let calls: { method: string; path: string; body: unknown }[];
let replies: Record<string, { status: number; json: unknown }>;

function serve(): void {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname;
    const method = init.method ?? "GET";
    calls.push({ method, path, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const reply = replies[`${method} ${path}`] ?? (path === "/me" ? { status: 200, json: me } : { status: 404, json: {} });
    return new Response(JSON.stringify(reply.json), { status: reply.status });
  });
}

function supabaseEnv(url = LOCAL_URL): void {
  vi.stubEnv("VITE_AUTH_MODE", "supabase");
  vi.stubEnv("VITE_SUPABASE_URL", url);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "test-anon-key");
}

function at(path: string): void {
  window.history.replaceState(null, "", path);
  syncRoute();
}

beforeEach(() => {
  resetAuth();
  useAuth.setState({ status: "loading" });
  useMe.setState({ name: "Maya" });
  me = NEWCOMER;
  calls = [];
  replies = {};
  createdWith.length = 0;
  fakeAuth.getSession = async () => ({ data: { session: null }, error: null });
  fakeAuth.signInWithPassword = async () => ({ data: { session: null }, error: new Error("Invalid login credentials") });
  fakeAuth.signUp = async () => ({ data: { session: null }, error: null });
  fakeAuth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe() {} } } });
  pendingInvite.clear();
  serve();
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetAuth();
  at("/");
});

describe("landing", () => {
  it("offers the demo, an office of your own, and sign in", () => {
    at("/");
    render(<App />);
    expect(screen.getByRole("link", { name: "Try the demo" }).getAttribute("href")).toBe("/demo");
    expect(screen.getByRole("link", { name: "Create your office" }).getAttribute("href")).toBe("/signup");
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/login");
  });
});

describe("verified accounts", () => {
  it("sends a signed-out visitor from the office to sign in, then back into the office", async () => {
    supabaseEnv("https://xyz.supabase.co");
    me = MEMBER;
    at("/app");
    render(<App />);
    await screen.findByRole("form", { name: "Sign in" });
    expect(window.location.pathname + window.location.search).toBe("/login?next=%2Fapp");
    // Deployed Supabase: only the email form, no local demo accounts.
    expect(screen.queryByRole("button", { name: "Join as Maya" })).toBeNull();

    const seen: unknown[] = [];
    fakeAuth.signInWithPassword = async (args) => {
      seen.push(args);
      return { data: { session: session("maya@northwind.example") }, error: null };
    };
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "maya@northwind.example" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "s3cret" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await screen.findByText("office here");
    expect(window.location.pathname).toBe("/app");
    expect(seen).toEqual([{ email: "maya@northwind.example", password: "s3cret" }]);
    expect(useMe.getState().name).toBe("Maya");
    expect(createdWith).toEqual([{ url: "https://xyz.supabase.co", key: "test-anon-key" }]);
  });

  it("restores a saved session straight into the office", async () => {
    supabaseEnv();
    me = MEMBER;
    fakeAuth.getSession = async () => ({ data: { session: session("maya@northwind.local", "restored") }, error: null });
    at("/app");
    render(<App />);
    await screen.findByText("office here");
    expect(useAuth.getState().token).toBe("restored");
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /me"]);
  });

  it("signs the local demo people in through Supabase Auth", async () => {
    supabaseEnv();
    me = MEMBER;
    const seen: unknown[] = [];
    fakeAuth.signInWithPassword = async (args) => {
      seen.push(args);
      return { data: { session: session("maya@northwind.local") }, error: null };
    };
    at("/login");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Join as Maya" }));
    await screen.findByText("office here");
    expect(seen).toEqual([{ email: "maya@northwind.local", password: "northwind-local-dev-only" }]);
  });

  it("shows a sign-in error and keeps the form usable", async () => {
    supabaseEnv();
    at("/login");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Join as Maya" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Invalid login credentials");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(screen.queryByText("office here")).toBeNull();
  });

  it("names the missing variables when env is absent", async () => {
    vi.stubEnv("VITE_AUTH_MODE", "supabase");
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    at("/login");
    render(<App />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.example" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toContain("VITE_SUPABASE_URL");
  });

  it("asks a new account to confirm its email, returning to the welcome page", async () => {
    supabaseEnv();
    const seen: unknown[] = [];
    fakeAuth.signUp = async (args) => {
      seen.push(args);
      return { data: { session: null }, error: null };
    };
    at("/signup");
    render(<App />);
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "sam@acme.example" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "long-enough" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect((await screen.findByRole("status")).textContent).toContain("sam@acme.example");
    expect(seen).toEqual([
      {
        email: "sam@acme.example",
        password: "long-enough",
        options: { emailRedirectTo: window.location.origin + "/welcome" },
      },
    ]);
  });

  it("takes a confirmed account without an organisation through welcome into its office", async () => {
    supabaseEnv();
    fakeAuth.getSession = async () => ({ data: { session: session("sam@acme.example") }, error: null });
    replies["POST /workspaces"] = {
      status: 201,
      json: { userId: "u2", displayName: "Sam", workspace: { id: "w2", name: "Acme", role: "owner" } },
    };
    at("/app");
    render(<App />);
    await screen.findByRole("region", { name: "Set up your organisation" });
    expect(window.location.pathname).toBe("/welcome");

    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: " Sam " } });
    fireEvent.change(screen.getByLabelText("Organisation name"), { target: { value: "Acme" } });
    fireEvent.click(screen.getByRole("button", { name: "Create office" }));

    await screen.findByText("office here");
    expect(window.location.pathname).toBe("/app");
    expect(calls.find((c) => c.path === "/workspaces")?.body).toEqual({ displayName: "Sam", organisationName: "Acme" });
    expect(useMe.getState().name).toBe("Sam");
  });

  it("joins an invited account to the team and hides the secret from the address bar", async () => {
    supabaseEnv();
    const token = "t".repeat(43);
    fakeAuth.getSession = async () => ({ data: { session: session("bob@acme.example") }, error: null });
    replies["POST /invites/accept"] = {
      status: 200,
      json: { userId: "u3", displayName: "Bob", workspace: { id: "w2", name: "Acme", role: "member" } },
    };
    at(`/invite#token=${token}`);
    render(<App />);
    expect(window.location.hash).toBe("");

    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Bob" } });
    fireEvent.click(screen.getByRole("button", { name: "Join the office" }));
    await screen.findByText("office here");
    expect(calls.find((c) => c.path === "/invites/accept")?.body).toEqual({ token, displayName: "Bob" });
    expect(pendingInvite.get()).toBeNull();
  });

  it("suggests the account's name once and lets the person clear it", async () => {
    supabaseEnv();
    fakeAuth.getSession = async () => ({ data: { session: session("sam@acme.example") }, error: null });
    at(`/invite#token=${"t".repeat(43)}`);
    render(<App />);
    const name = (await screen.findByLabelText("Your name")) as HTMLInputElement;
    await vi.waitFor(() => expect(name.value).toBe("sam"));
    // Clearing the suggestion to type another name must not bring it back.
    fireEvent.change(name, { target: { value: "" } });
    await new Promise((r) => setTimeout(r, 20));
    expect(name.value).toBe("");
    fireEvent.change(name, { target: { value: "Sam Lee" } });
    expect(name.value).toBe("Sam Lee");
  });

  it("shows why an invitation failed and lets the person try again", async () => {
    supabaseEnv();
    fakeAuth.getSession = async () => ({ data: { session: session("eve@acme.example") }, error: null });
    replies["POST /invites/accept"] = {
      status: 403,
      json: { error: "wrong_email", message: "Sign in with the confirmed email address that was invited." },
    };
    at(`/invite#token=${"t".repeat(43)}`);
    render(<App />);
    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Eve" } });
    fireEvent.click(screen.getByRole("button", { name: "Join the office" }));
    expect((await screen.findByRole("alert")).textContent).toContain("invited");
    expect(screen.getByRole("button", { name: "Join the office" })).toBeTruthy();
  });

  it("never lets a token refresh open the office for an account without an organisation", async () => {
    supabaseEnv();
    let onChange!: (event: string, s: FakeSession | null) => void;
    fakeAuth.onAuthStateChange = (cb) => {
      onChange = cb as typeof onChange;
      return { data: { subscription: { unsubscribe() {} } } };
    };
    fakeAuth.getSession = async () => ({ data: { session: session("sam@acme.example") }, error: null });
    at("/welcome");
    render(<App />);
    await screen.findByRole("region", { name: "Set up your organisation" });
    onChange("TOKEN_REFRESHED", session("sam@acme.example", "fresh"));
    expect(useAuth.getState()).toMatchObject({ status: "needs-workspace", token: "fresh" });
    onChange("SIGNED_OUT", null);
    expect(useAuth.getState().status).toBe("signed-out");
  });

  it("keeps the office closed while the session check is still running", async () => {
    supabaseEnv();
    let release!: () => void;
    fakeAuth.getSession = () =>
      new Promise((resolve) => {
        release = () => resolve({ data: { session: session("maya@northwind.local") }, error: null });
      });
    me = MEMBER;
    at("/app");
    render(<App />);
    expect(screen.getByTestId("entry-waiting")).toBeTruthy();
    expect(window.location.pathname).toBe("/app");
    release();
    await screen.findByText("office here");
  });
});

describe("dev auth builds", () => {
  it("open the office directly and explain that accounts are off", async () => {
    vi.stubEnv("VITE_AUTH_MODE", "");
    at("/app");
    const view = render(<App />);
    await screen.findByText("office here");
    view.unmount();

    at("/signup");
    render(<App />);
    expect(screen.getByRole("region", { name: "Accounts unavailable" })).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it("keep developer office links working", async () => {
    vi.stubEnv("VITE_AUTH_MODE", "");
    at("/?name=Arjun&noao");
    render(<App />);
    await screen.findByText("office here");
  });
});
