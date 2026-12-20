// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { stopNet } from "../net/connection.js";
import { useNet } from "../net/store.js";
import { useMe } from "../office/me.js";
import AuthGate from "./AuthGate.js";
import { resetAuth, useAuth } from "./session.js";

interface FakeSession {
  access_token: string;
  user: { email: string };
}

interface FakeAuth {
  getSession: () => Promise<{ data: { session: FakeSession | null }; error: Error | null }>;
  signInWithPassword: (
    args: unknown,
  ) => Promise<{ data: { session: FakeSession | null }; error: Error | null }>;
  onAuthStateChange: (cb: unknown) => { data: { subscription: { unsubscribe(): void } } };
}

const { fakeAuth, createdWith } = vi.hoisted(() => ({
  fakeAuth: {
    getSession: async () => ({ data: { session: null }, error: null }),
    signInWithPassword: async () => ({
      data: { session: null },
      error: new Error("Invalid login credentials"),
    }),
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

function supabaseEnv(url: string = LOCAL_URL): void {
  vi.stubEnv("VITE_AUTH_MODE", "supabase");
  vi.stubEnv("VITE_SUPABASE_URL", url);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "test-anon-key");
}

beforeEach(() => {
  vi.stubEnv("VITE_AUTH_MODE", "");
  resetAuth();
  useMe.setState({ name: "Maya" });
  useNet.setState({ status: "offline", selfId: null, players: {}, npcs: {}, chat: [] });
  fakeAuth.getSession = async () => ({ data: { session: null }, error: null });
  fakeAuth.signInWithPassword = async () => ({
    data: { session: null },
    error: new Error("Invalid login credentials"),
  });
  createdWith.length = 0;
});

afterEach(() => {
  cleanup();
  stopNet();
  vi.unstubAllEnvs();
  resetAuth();
});

describe("AuthGate dev mode", () => {
  it("joins straight in and offers a name picker", async () => {
    render(
      <AuthGate>
        <p>office here</p>
      </AuthGate>,
    );
    expect(screen.getByText("office here")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Maya — switch" })).toBeTruthy();
  });

  it("rejoins with the picked name", async () => {
    render(
      <AuthGate>
        <p>office here</p>
      </AuthGate>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Maya — switch" }));
    fireEvent.click(screen.getByRole("button", { name: "Join as Arjun" }));
    await waitFor(() => expect(useMe.getState().name).toBe("Arjun"));
    expect(screen.getByRole("button", { name: "Arjun — switch" })).toBeTruthy();
  });

  it("accepts a custom name", async () => {
    render(
      <AuthGate>
        <p>office here</p>
      </AuthGate>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Maya — switch" }));
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Bob" } });
    fireEvent.click(screen.getByRole("button", { name: "Join" }));
    await waitFor(() => expect(useMe.getState().name).toBe("Bob"));
  });
});

describe("AuthGate dev mode, deployed build (first visit)", () => {
  beforeEach(() => {
    vi.stubEnv("PROD", true);
  });

  it("asks who you are before the office loads, and joins with a typed name", async () => {
    useMe.setState({ name: "Maya", chosen: false });
    render(
      <AuthGate>
        <p>office here</p>
      </AuthGate>,
    );
    expect(screen.getByRole("dialog", { name: "Who are you?" })).toBeTruthy();
    expect(screen.queryByText("office here")).toBeNull();
    const join = screen.getByRole("button", { name: "Join" }) as HTMLButtonElement;
    expect(join.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "  Priya " } });
    fireEvent.click(join);
    await waitFor(() => expect(screen.getByText("office here")).toBeTruthy());
    expect(useMe.getState().name).toBe("Priya");
    expect(useMe.getState().chosen).toBe(true);
    expect(useAuth.getState().token).toBe("dev:Priya");
    expect(screen.getByRole("button", { name: "Priya — switch" })).toBeTruthy();
  });

  it("offers the demo people as one-click choices", async () => {
    useMe.setState({ name: "Maya", chosen: false });
    render(
      <AuthGate>
        <p>office here</p>
      </AuthGate>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Join as Arjun" }));
    await waitFor(() => expect(screen.getByText("office here")).toBeTruthy());
    expect(useMe.getState().name).toBe("Arjun");
    expect(useAuth.getState().token).toBe("dev:Arjun");
  });

  it("skips the card when this browser already chose a name", () => {
    useMe.setState({ name: "Arjun", chosen: true });
    render(
      <AuthGate>
        <p>office here</p>
      </AuthGate>,
    );
    expect(screen.getByText("office here")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Who are you?" })).toBeNull();
  });
});

describe("AuthGate supabase mode", () => {
  // Signing in moved to the /login page; app/App.test.tsx covers it end to end.
  it("keeps the office closed until the session belongs to an organisation", () => {
    supabaseEnv();
    for (const status of ["loading", "signed-out", "busy", "needs-workspace", "error"] as const) {
      useAuth.setState({ status });
      const view = render(
        <AuthGate>
          <p>office here</p>
        </AuthGate>,
      );
      expect(screen.queryByText("office here")).toBeNull();
      expect(screen.getByTestId("entry-waiting")).toBeTruthy();
      view.unmount();
    }
  });

  it("opens the office for a member", () => {
    supabaseEnv();
    useAuth.setState({ status: "signed-in", token: "jwt" });
    render(
      <AuthGate>
        <p>office here</p>
      </AuthGate>,
    );
    expect(screen.getByText("office here")).toBeTruthy();
  });
});
