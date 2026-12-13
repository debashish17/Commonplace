import { create } from "zustand";
import { Caption, SERVER_MESSAGE } from "@office/shared";
import type { CaptionSegment } from "./assembly.js";

/** The live caption list (interim included); the finals feed "End meeting". */
export const CAPTIONS_MAX = 50;
/** Mirrors the server buffer cap so the client's assembly matches the room's. */
export const FINALS_MAX = 500;

export type ReceivedCaption = Caption;

interface CaptionState {
  captions: ReceivedCaption[];
  finals: CaptionSegment[];
  /**
   * Transcript text preserved after a live-session recovery rejection
   * (see `endMeeting.ts`): parked here because the last-person-out path
   * has already left the call (and its panel) by the time the rejection
   * arrives. The transcript panel consumes it into the paste box for
   * explicit review; it is never auto-submitted.
   */
  recoveredTranscript: string | null;
  pushCaption(caption: ReceivedCaption): void;
  clearCaptions(): void;
  preserveRecoveredTranscript(text: string): void;
  takeRecoveredTranscript(): string | null;
}

export const useCaptions = create<CaptionState>()((set, get) => ({
  captions: [],
  finals: [],
  recoveredTranscript: null,

  pushCaption: (caption) =>
    set((state) => {
      const captions = [...state.captions, caption].slice(-CAPTIONS_MAX);
      if (!caption.final) return { captions };
      const finals = [...state.finals, { name: caption.name, text: caption.text, ts: caption.ts }];
      return { captions, finals: finals.slice(-FINALS_MAX) };
    }),

  clearCaptions: () => set({ captions: [], finals: [], recoveredTranscript: null }),

  preserveRecoveredTranscript: (text) =>
    set({ recoveredTranscript: text.trim().length > 0 ? text : null }),

  takeRecoveredTranscript: () => {
    const text = get().recoveredTranscript;
    if (text !== null) set({ recoveredTranscript: null });
    return text;
  },
}));

/** The room surface the binding needs; the office room satisfies it structurally. */
export interface CaptionListenerRoom {
  onMessage(type: string, callback: (message: unknown) => void): void;
}

/**
 * Collect the room's `caption` broadcasts into the store (P5-B's connection calls this
 * on join — see report R2). Malformed broadcasts are dropped, never rendered.
 */
export function bindCaptionRoom(room: CaptionListenerRoom): void {
  room.onMessage(SERVER_MESSAGE.caption, (message: unknown) => {
    const parsed = Caption.safeParse(message);
    if (!parsed.success) return;
    useCaptions.getState().pushCaption(parsed.data);
  });
}

/** The final segments "End meeting" assembles, in arrival order. */
export function finalSegments(): CaptionSegment[] {
  return useCaptions.getState().finals;
}

/** Clear the live list and the finals (a meeting was posted, or the call ended). */
export function clearCaptions(): void {
  useCaptions.getState().clearCaptions();
}

/** Park recoverable transcript text for the next transcript panel (never auto-submitted). */
export function preserveRecoveredTranscript(text: string): void {
  useCaptions.getState().preserveRecoveredTranscript(text);
}

/** Take (and clear) any parked recoverable transcript text, or null. */
export function takeRecoveredTranscript(): string | null {
  return useCaptions.getState().takeRecoveredTranscript();
}
