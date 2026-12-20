import { create } from "zustand";
import { DemoSession, demoToken, type DemoSession as DemoSessionData } from "@office/shared";
import { ApiError } from "../api/error.js";
import { useMe } from "../office/me.js";

/**
 * The guest demo on the web (user-flow step 4). `/demo` asks the server for a private copy of
 * the demo office (`POST /demo/sessions`) and, while the page is open, every request and the
 * room join carry that copy's guest token for the person being played. The copy's secret is
 * kept in this tab only (sessionStorage), so a reload continues the same demo and closing the
 * tab forgets it.
 */

export type DemoStatus = "idle" | "starting" | "ready" | "ended" | "failed";

interface DemoState {
  status: DemoStatus;
  session: DemoSessionData | null;
  error: string | null;
  /** True while the demo page is mounted: only then do tokens and the room use the copy. */
  active: boolean;
  start(): Promise<void>;
  /** The copy ran out; the page offers to start again. */
  end(): void;
  leave(): void;
}

const STORAGE_KEY = "commonplace.demo";

function serverUrl(): string {
  return import.meta.env.VITE_SERVER_URL?.trim() || "http://localhost:2567";
}

function saved(now = Date.now()): DemoSessionData | null {
  try {
    const parsed = DemoSession.safeParse(JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null"));
    return parsed.success && parsed.data.expiresAt > now + 60_000 ? parsed.data : null;
  } catch {
    return null;
  }
}

async function requestSession(): Promise<DemoSessionData> {
  let response: Response;
  try {
    response = await fetch(`${serverUrl()}/demo/sessions`, { method: "POST" });
  } catch {
    throw new ApiError(0, "network", "Could not reach the office. Check your connection and try again.");
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const envelope = (body ?? {}) as { error?: unknown; message?: unknown };
    throw new ApiError(
      response.status,
      typeof envelope.error === "string" ? envelope.error : `http_${response.status}`,
      typeof envelope.message === "string" ? envelope.message : "The demo could not start.",
    );
  }
  return DemoSession.parse(body);
}

/**
 * The one request in flight: a page that mounts twice (React development mode, a quick
 * back-and-forth) shares it instead of starting a second copy.
 */
let inFlight: Promise<DemoSessionData> | null = null;

function obtain(): Promise<DemoSessionData> {
  const resumed = saved();
  if (resumed) return Promise.resolve(resumed);
  inFlight ??= requestSession().then(
    (session) => {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
      inFlight = null;
      return session;
    },
    (err: unknown) => {
      inFlight = null;
      throw err;
    },
  );
  return inFlight;
}

export const useDemo = create<DemoState>()((set, get) => ({
  status: "idle",
  session: null,
  error: null,
  active: false,

  start: async () => {
    const current = get().session;
    if (current && current.expiresAt > Date.now()) {
      set({ active: true, status: "ready" });
      return;
    }
    set({ active: true, status: "starting", error: null });
    try {
      const session = await obtain();
      if (!get().active) return;
      const first = session.people[0]!;
      const current = session.people.find((p) => p.name === useMe.getState().name) ?? first;
      useMe.setState({ name: current.name });
      set({ status: "ready", session });
    } catch (err) {
      set({ status: "failed", error: err instanceof Error ? err.message : "The demo could not start." });
    }
  },

  end: () => {
    sessionStorage.removeItem(STORAGE_KEY);
    set({ status: "ended", session: null });
  },

  // The session stays for a return to /demo in this tab; only its use stops.
  leave: () => set({ active: false, status: "idle", error: null }),
}));

/** The person key the guest is playing, from the name in the office's identity store. */
export function demoPersonKey(session: DemoSessionData): string {
  const name = useMe.getState().name.trim();
  return session.people.find((p) => p.name === name)?.key ?? session.people[0]!.key;
}

/** The guest token while the demo page is open and ready, otherwise null. */
export function activeDemoToken(): string | null {
  const { active, session } = useDemo.getState();
  return active && session ? demoToken(session.secret, demoPersonKey(session)) : null;
}

/** The guest copy's workspace while the demo page is open, otherwise null. */
export function activeDemoWorkspace(): string | null {
  const { active, session } = useDemo.getState();
  return active && session ? session.workspaceId : null;
}

