import { create } from "zustand";
import {
  Caption,
  CaptionAck,
  CallSessionMessage,
  SERVER_MESSAGE,
  type CallSessionMessage as CallSessionMessageView,
} from "@office/shared";
import type { CaptionSegment } from "./assembly.js";
import {
  announceCaptionSession,
  handleCaptionAck,
  retryPendingCaptions,
} from "./sender.js";

/**
 * Monotonic received-caption counters (V2-3B.1 second-speaker trace): counts
 * every caption broadcast accepted by speaker and finality for the page's
 * lifetime. Unlike the capped live list they never evict, so tests/harnesses
 * can prove per-speaker delivery (and mute exclusion) by counter deltas
 * instead of slicing a rolling DOM list. Counts only — never text.
 */
export interface CaptionStats {
  receivedInterim: number;
  receivedFinal: number;
  bySpeaker: Record<string, { interim: number; final: number }>;
}

let statsInterim = 0;
let statsFinal = 0;
const statsBySpeaker = new Map<string, { interim: number; final: number }>();

function countReceived(caption: ReceivedCaption): void {
  const per = statsBySpeaker.get(caption.name) ?? { interim: 0, final: 0 };
  if (caption.final) {
    statsFinal += 1;
    per.final += 1;
  } else {
    statsInterim += 1;
    per.interim += 1;
  }
  statsBySpeaker.set(caption.name, per);
}

/** Snapshot of the monotonic received-caption counters (see above). */
export function captionStats(): CaptionStats {
  return {
    receivedInterim: statsInterim,
    receivedFinal: statsFinal,
    bySpeaker: Object.fromEntries(
      [...statsBySpeaker].map(([name, per]) => [name, { ...per }]),
    ),
  };
}

/** The live caption list (interim included); the finals feed "End meeting". */
export const CAPTIONS_MAX = 50;
/**
 * Finals kept for end-of-meeting/recovery mirror the active server session
 * bounds (V2-3B.2 `sessionTranscript.ts`: 1000 segments, 100000 assembled
 * characters), so a long meeting's start survives locally. This is a bounded
 * PREFIX: once either bound is hit later finals are refused whole (counted
 * in `finalsOmitted`, never partially stored) and kept lines are never
 * evicted — the old newest-500 slice silently dropped the earliest speech.
 * Once any final is omitted the prefix is sealed: further finals are
 * counted without appending (even a short line that would fit) until
 * `clearCaptions()` resets the mirror for a new call.
 */
export const FINALS_MAX = 1000;
export const FINALS_MAX_CHARS = 100_000;

export type ReceivedCaption = Caption;

interface CaptionState {
  captions: ReceivedCaption[];
  finals: CaptionSegment[];
  /** Assembled `Name: text` characters currently kept in `finals`. */
  finalsChars: number;
  /** Final segments refused whole because a finals bound was hit (count only). */
  finalsOmitted: number;
  pushCaption(caption: ReceivedCaption): void;
  clearCaptions(): void;
}

// Recovered transcripts from failed live saves do not live here: they are
// bound to their origin room/call in `../recovery.ts`, so ordinary caption
// cleanup (and the next call's captions) can never drop or inherit them.
export const useCaptions = create<CaptionState>()((set) => ({
  captions: [],
  finals: [],
  finalsChars: 0,
  finalsOmitted: 0,

  pushCaption: (caption) => {
    countReceived(caption);
    set((state) => {
      // The scrolling live list is independent: newest captions only.
      const captions = [...state.captions, caption].slice(-CAPTIONS_MAX);
      if (!caption.final) return { captions };
      // A retried scoped final broadcast again (or a duplicate routed
      // here) must not double the local record: segment identity wins.
      if (
        caption.segmentId !== undefined &&
        state.finals.some((f) => f.segmentId === caption.segmentId)
      ) {
        return { captions };
      }
      const line = `${caption.name}: ${caption.text}`;
      const separator = state.finals.length > 0 ? 1 : 0;
      if (
        state.finalsOmitted > 0 ||
        state.finals.length + 1 > FINALS_MAX ||
        state.finalsChars + separator + line.length > FINALS_MAX_CHARS
      ) {
        return { captions, finalsOmitted: state.finalsOmitted + 1 };
      }
      return {
        captions,
        finals: [
          ...state.finals,
          {
            name: caption.name,
            text: caption.text,
            ts: caption.ts,
            ...(caption.segmentId !== undefined ? { segmentId: caption.segmentId } : {}),
            ...(caption.sessionId !== undefined ? { sessionId: caption.sessionId } : {}),
            ...(caption.trackId !== undefined ? { trackId: caption.trackId } : {}),
            ...(caption.clientSeq !== undefined ? { clientSeq: caption.clientSeq } : {}),
          },
        ],
        finalsChars: state.finalsChars + separator + line.length,
      };
    });
  },

  // Clears the lists only: the monotonic counters above intentionally
  // survive so per-speaker delivery stays provable across calls.
  clearCaptions: () => set({ captions: [], finals: [], finalsChars: 0, finalsOmitted: 0 }),
}));

/** The room surface the binding needs; the office room satisfies it structurally. */
export interface CaptionListenerRoom {
  onMessage(type: string, callback: (message: unknown) => void): void;
}

/** Subscribers notified of every `call_session` announcement (V2-3B.2). */
type CallSessionListener = (message: CallSessionMessageView) => void;
const callSessionListeners = new Set<CallSessionListener>();

export function subscribeCallSession(fn: CallSessionListener): () => void {
  callSessionListeners.add(fn);
  return () => {
    callSessionListeners.delete(fn);
  };
}

/**
 * Apply one `call_session` announcement: fence/adopt the sender context
 * and notify subscribers (the calls store stops capture on close).
 * Returns the parsed message, or null when malformed.
 */
export function handleCallSessionMessage(message: unknown): CallSessionMessageView | null {
  const parsed = CallSessionMessage.safeParse(message);
  if (!parsed.success) return null;
  announceCaptionSession(parsed.data.sessionId, parsed.data.state);
  for (const fn of callSessionListeners) fn(parsed.data);
  return parsed.data;
}

/**
 * Collect the room's `caption` broadcasts into the store (P5-B's connection calls this
 * on join — see report R2). Malformed broadcasts are dropped, never rendered.
 * Also binds post-commit `caption_ack`s (pending-final retry bookkeeping)
 * and `call_session` announcements, then retries any unacknowledged
 * finals on the fresh room (bounded; see `sender.ts`).
 */
export function bindCaptionRoom(room: CaptionListenerRoom): void {
  room.onMessage(SERVER_MESSAGE.caption, (message: unknown) => {
    const parsed = Caption.safeParse(message);
    if (!parsed.success) return;
    useCaptions.getState().pushCaption(parsed.data);
  });
  room.onMessage(SERVER_MESSAGE.captionAck, (message: unknown) => {
    const parsed = CaptionAck.safeParse(message);
    if (!parsed.success) return;
    handleCaptionAck(parsed.data);
  });
  room.onMessage(SERVER_MESSAGE.callSession, (message: unknown) => {
    handleCallSessionMessage(message);
  });
  const send = (room as { send?: unknown }).send;
  if (typeof send === "function") {
    retryPendingCaptions(room as unknown as { send(type: string, message: unknown): void });
  }
}

/** The final segments "End meeting" assembles, in arrival order. */
export function finalSegments(): CaptionSegment[] {
  return useCaptions.getState().finals;
}

/** Clear the live list and the finals (a meeting was posted, or the call ended). */
export function clearCaptions(): void {
  useCaptions.getState().clearCaptions();
}
