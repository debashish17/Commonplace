import { create } from "zustand";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { WORKSPACE_ID, type Me } from "@office/shared";
import { accountApi } from "../api/account.js";
import { useMe } from "../office/me.js";
import { activeDemoToken, activeDemoWorkspace } from "./demo.js";

/** Which sign-in the app uses: forgeable dev names, or verified Supabase accounts. */
export type AuthMode = "dev" | "supabase";

export function authMode(): AuthMode {
  return import.meta.env.VITE_AUTH_MODE === "supabase" ? "supabase" : "dev";
}

function envValue(name: string): string | null {
  const raw = (import.meta.env[name] as string | undefined)?.trim();
  return raw ? raw : null;
}

export function supabaseUrl(): string | null {
  return envValue("VITE_SUPABASE_URL");
}

export function supabaseAnonKey(): string | null {
  return envValue("VITE_SUPABASE_ANON_KEY");
}

/** Only a local Supabase (the CLI) gets the Join-as-Maya/Arjun buttons; anything else gets the email form. */
export function isLocalSupabaseUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

export interface SeedUser {
  key: "maya" | "arjun";
  name: string;
  email: string;
}

export const SEED_USERS: SeedUser[] = [
  { key: "maya", name: "Maya", email: "maya@northwind.local" },
  { key: "arjun", name: "Arjun", email: "arjun@northwind.local" },
];

/**
 * The local-only test password for the Join-as buttons. It must match
 * `SEED_PASSWORD_FALLBACK` in `apps/server/src/db/seed.ts`, is documented there as
 * local-only, and is only ever sent to a local Supabase URL (see `signInSeed`).
 */
export const SEED_PASSWORD_LOCAL_ONLY = "northwind-local-dev-only";

/** An invitation waiting for its recipient to confirm their email (survives the email round trip). */
const PENDING_INVITE_KEY = "commonplace.pendingInvite";

export const pendingInvite = {
  get(): string | null {
    try {
      return localStorage.getItem(PENDING_INVITE_KEY);
    } catch {
      return null;
    }
  },
  set(token: string): void {
    try {
      localStorage.setItem(PENDING_INVITE_KEY, token);
    } catch {
      /* storage blocked: the person reopens the link instead */
    }
  },
  clear(): void {
    try {
      localStorage.removeItem(PENDING_INVITE_KEY);
    } catch {
      /* nothing stored */
    }
  },
};

let client: SupabaseClient | null = null;

/** The lazily created Supabase client; it throws naming the variable when env is missing. */
export function getSupabase(): SupabaseClient {
  if (!client) {
    const url = supabaseUrl();
    const key = supabaseAnonKey();
    if (!url || !key) {
      throw new Error("supabase sign-in needs VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY");
    }
    client = createClient(url, key);
    // Token refreshes only update the token. Whether the person may enter an office is decided
    // by `/me` in the flows below, never by a session event.
    client.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        useAuth.setState({ status: "signed-out", token: null, me: null });
      } else if (session) {
        useAuth.setState({ token: session.access_token });
      }
    });
  }
  return client;
}

/** Drops the cached client (tests); the next `getSupabase` builds a fresh one. */
export function resetSupabaseClient(): void {
  client = null;
}

/** Resets the store and the client (tests). */
export function resetAuth(): void {
  resetSupabaseClient();
  useAuth.setState({ status: "signed-out", token: null, error: null, me: null });
}

/**
 * Where the person stands:
 * - `loading`: restoring a saved session (verified builds, first render)
 * - `signed-out`: no session
 * - `busy`: a sign-in, sign-up or account request is in flight
 * - `needs-workspace`: signed in, but not yet in an organisation (onboarding or an invitation)
 * - `signed-in`: signed in with an organisation; the office may load
 * - `error`: the last step failed; `error` says why and the form stays usable
 */
export type AuthStatus = "loading" | "signed-out" | "busy" | "needs-workspace" | "signed-in" | "error";

/** What `signUp` asks the page to show next. */
export type SignUpResult = "check-email" | "signed-in" | "failed";

interface AuthState {
  status: AuthStatus;
  /** The last known access token; `getAuthToken` reads the live session instead. */
  token: string | null;
  error: string | null;
  /** The caller and their workspace, from `GET /me` (verified builds). */
  me: Me | null;
  restoreSession(): Promise<void>;
  signInDev(name: string): void;
  signInSeed(key: SeedUser["key"]): Promise<void>;
  signInEmail(email: string, password: string): Promise<void>;
  signUp(email: string, password: string, confirmTo: string): Promise<SignUpResult>;
  createWorkspace(displayName: string, organisationName: string): Promise<void>;
  acceptInvite(inviteToken: string, displayName: string): Promise<void>;
  signOut(): Promise<boolean>;
}

function messageOf(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "Something went wrong. Please try again.";
}

async function liveToken(): Promise<string> {
  const { data, error } = await getSupabase().auth.getSession();
  if (error) throw error;
  if (!data.session) throw new Error("Your session has ended. Sign in again.");
  return data.session.access_token;
}

export const useAuth = create<AuthState>()((set, get) => {
  /** Applies `/me`: the office name tag follows the profile, the status follows the workspace. */
  function settle(me: Me, token: string): void {
    useMe.getState().setName(me.displayName);
    set({ me, token, error: null, status: me.workspace ? "signed-in" : "needs-workspace" });
  }

  async function enter(token: string): Promise<void> {
    settle(await accountApi.me(token), token);
  }

  /** Runs one account step; a failure leaves the person where they were, with the reason shown. */
  async function step(run: () => Promise<void>): Promise<void> {
    const before = get().status;
    const back: AuthStatus =
      before === "needs-workspace" || before === "signed-in" ? before : "signed-out";
    set({ status: "busy", error: null });
    try {
      await run();
    } catch (err) {
      set({ status: back, error: messageOf(err) });
    }
  }

  return {
    status: authMode() === "supabase" ? "loading" : "signed-out",
    token: null,
    error: null,
    me: null,

    restoreSession: async () => {
      set({ status: "loading", error: null });
      try {
        const { data, error } = await getSupabase().auth.getSession();
        if (error) throw error;
        if (!data.session) {
          set({ status: "signed-out", token: null, me: null });
          return;
        }
        await enter(data.session.access_token);
      } catch (err) {
        set({ status: "error", token: null, me: null, error: messageOf(err) });
      }
    },

    signInDev: (name) => {
      const clean = name.trim() || "Maya";
      useMe.getState().setName(clean);
      set({ status: "signed-in", token: `dev:${clean}`, error: null });
    },

    signInSeed: (key) =>
      step(async () => {
        const user = SEED_USERS.find((entry) => entry.key === key);
        const url = supabaseUrl();
        if (!user || !url || !isLocalSupabaseUrl(url)) {
          throw new Error("the seeded sign-in is only for local Supabase");
        }
        const { data, error } = await getSupabase().auth.signInWithPassword({
          email: user.email,
          password: SEED_PASSWORD_LOCAL_ONLY,
        });
        if (error) throw error;
        if (!data.session) throw new Error("sign-in returned no session");
        await enter(data.session.access_token);
      }),

    signInEmail: (email, password) =>
      step(async () => {
        const { data, error } = await getSupabase().auth.signInWithPassword({ email, password });
        if (error) throw error;
        if (!data.session) throw new Error("sign-in returned no session");
        await enter(data.session.access_token);
      }),

    signUp: async (email, password, confirmTo) => {
      let result: SignUpResult = "failed";
      await step(async () => {
        const { data, error } = await getSupabase().auth.signUp({
          email,
          password,
          options: { emailRedirectTo: confirmTo },
        });
        if (error) throw error;
        if (!data.session) {
          // Email confirmation is on: the person comes back through the link in their inbox.
          set({ status: "signed-out" });
          result = "check-email";
          return;
        }
        await enter(data.session.access_token);
        result = "signed-in";
      });
      return result;
    },

    createWorkspace: (displayName, organisationName) =>
      step(async () => {
        const token = await liveToken();
        settle(await accountApi.createWorkspace(token, { displayName, organisationName }), token);
      }),

    acceptInvite: (inviteToken, displayName) =>
      step(async () => {
        const token = await liveToken();
        settle(await accountApi.acceptInvite(token, inviteToken, displayName), token);
        pendingInvite.clear();
      }),

    signOut: async () => {
      const result = await getSupabase()
        .auth.signOut({ scope: "local" })
        .catch(() => null);
      if (!result || result.error) {
        set({ error: "Could not sign out. Check your connection and try again." });
        return false;
      }
      pendingInvite.clear();
      set({ status: "signed-out", token: null, me: null, error: null });
      return true;
    },
  };
});

/**
 * The token for the HTTP Bearer header and the room's `client.auth.token`: `dev:<name>` in
 * dev mode, the live Supabase session otherwise, so a refreshed token is used on the next
 * (re)connect. Null only when supabase mode has no session.
 */
/**
 * The workspace the room join names: the guest demo's copy, the signed-in member's
 * organisation, or (dev auth) the demo workspace. The server checks it against the token.
 */
export function currentWorkspaceId(): string {
  return activeDemoWorkspace() ?? useAuth.getState().me?.workspace?.id ?? WORKSPACE_ID;
}

export async function getAuthToken(): Promise<string | null> {
  // A guest demo in progress (user-flow step 4) speaks for its own private copy.
  const guest = activeDemoToken();
  if (guest) return guest;
  if (authMode() === "dev") {
    return `dev:${useMe.getState().name.trim() || "Maya"}`;
  }
  try {
    const { data } = await getSupabase().auth.getSession();
    return data.session?.access_token ?? useAuth.getState().token;
  } catch {
    return useAuth.getState().token;
  }
}
