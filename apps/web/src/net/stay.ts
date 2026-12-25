import { beforeLeaving } from "../auth/store";
import { connect, leaveOffice, useNet, type JoinAs } from "./room";

/**
 * Keeps you in the office (docs/rethink/REVIEW.md R20). A short drop comes back by itself to the
 * same place; after that the room lets you go, and until now the page stayed "offline" for good.
 * This joins again, sooner first and then every half minute, with a fresh sign-in each time.
 */
const WAIT_SECONDS = [1, 2, 5, 10, 20, 30];
/** A connection that held this long starts over with the short waits. */
const SETTLED_MS = 10_000;

export const waitBefore = (attempt: number): number => WAIT_SECONDS[Math.min(attempt, WAIT_SECONDS.length - 1)] * 1000;

/** Who to join as, asked before every try; null when nobody is signed in any more. */
export type Credentials = () => Promise<JoinAs | null>;

let who: Credentials | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let attempt = 0;
let onlineSince = 0;

async function enter(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  const ask = who;
  if (!ask) return;
  try {
    const as = await ask();
    if (as && who === ask) await connect(as);
  } catch {
    // The sign-in could not be checked (no network): the same as not reaching the office.
    useNet.setState({ status: "offline", lost: true });
    again();
  }
}

function again(): void {
  if (timer || !who || useNet.getState().ended) return;
  timer = setTimeout(() => void enter(), waitBefore(attempt));
  attempt += 1;
}

useNet.subscribe((s, before) => {
  if (s.status === before.status) return;
  if (s.status === "online") onlineSince = Date.now();
  if (s.status !== "offline") return;
  if (onlineSince && Date.now() - onlineSince > SETTLED_MS) attempt = 0;
  onlineSince = 0;
  again();
});

// Signing out, or becoming somebody else: leave, and do not come back as whoever you were.
beforeLeaving.add(() => {
  who = null;
  if (timer) clearTimeout(timer);
  timer = null;
  return leaveOffice();
});

/** Try now instead of waiting. */
export function tryNow(): void {
  const { status } = useNet.getState();
  if (who && status === "offline") void enter();
}

/** Join as this person and stay in; call the result to stop trying. */
export function stayIn(credentials: Credentials): () => void {
  who = credentials;
  attempt = 0;
  void enter();
  const awake = () => { if (!document.hidden) tryNow(); };
  window.addEventListener("online", tryNow);
  document.addEventListener("visibilitychange", awake);
  return () => {
    if (who === credentials) who = null;
    if (timer) clearTimeout(timer);
    timer = null;
    window.removeEventListener("online", tryNow);
    document.removeEventListener("visibilitychange", awake);
  };
}
