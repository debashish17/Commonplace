import { create } from "zustand";
import { WORKSPACE_ID } from "@office/shared";
import { useNet } from "../net/store.js";

/**
 * Recovered live-meeting transcripts (Phase 4A.3 room recovery): when the
 * server does not save a live meeting (the recoverable 409
 * `live_session_expired`, which ambiguously also covers incomplete capture
 * and proves neither — see `captions/endMeeting.ts`), the client copy is
 * preserved here for explicit review instead of being auto-submitted or
 * filed under whatever room the user has since walked into.
 *
 * A recovery is bound at request time to the originating workspace, user,
 * room and call session. It lives only in this in-memory store: never in
 * web storage, never in the paste box, and never as part of a new call's
 * captions. Saving posts it (keyless, like an ordinary reviewed paste) under
 * its origin room only after an explicit confirmation in the UI; discarding
 * drops it. Entries clear on confirmed save, on discard, and when the known
 * signed-in identity changes; a late callback whose captured identity no
 * longer matches the current one is ignored.
 */

/** The workspace/user/room/call a recovered transcript belongs to. */
export interface RecoveryBinding {
  workspaceId: string;
  /** Originating user's id; null when no signed-in player was known at capture. */
  userId: string | null;
  /** The room the call was in when the save was attempted (the origin room). */
  zoneId: string;
  /** The logical call session of the failed save, when there was one. */
  sessionId: string | null;
  /**
   * Finals the local bounded mirror refused after its prefix bound was hit
   * (see `captions/store.ts`), captured at request time. Absent/0 = the
   * local copy itself omitted nothing (it may still be incomplete for
   * other reasons, which the card always states).
   */
  omittedFinals?: number;
}

export interface RecoveredMeeting extends RecoveryBinding {
  /** Stable identity of the entry (its binding); repeat failures dedupe on it. */
  id: string;
  /** The text under review; UI edits write back here so they survive unmounts. */
  text: string;
  /** The text as originally parked, before any user edit. */
  originalText: string;
  /** Later finals not kept in this copy (see RecoveryBinding.omittedFinals). */
  omittedFinals: number;
}

/** The signed-in user's display name from the self player ("You" fallback). */
export function currentRecoverySelfName(): string {
  const net = useNet.getState();
  if (!net.selfId) return "You";
  return net.players[net.selfId]?.name ?? "You";
}

/**
 * Compose a recovery copy from SNAPSHOTS taken before any drain wait
 * (V2-3B.3 lead correction): echoed finals plus pending payloads whose
 * segment identity is not already among them (an unacked final may
 * never have echoed back). Pure over its inputs — callers snapshot
 * finals/pending/self-name at request time and never read live stores
 * again after awaiting, so a room switch or close during the wait can
 * neither inject another session's words nor lose unresolved ones.
 */
export function composeRecoveryText(
  finals: readonly { name: string; text: string; segmentId?: string }[],
  pending: readonly { segmentId: string; text: string }[],
  selfName: string,
): string {
  const known = new Set(
    finals.flatMap((f) => (f.segmentId !== undefined ? [f.segmentId] : [])),
  );
  const extra = pending
    .filter((p) => !known.has(p.segmentId))
    .map((p) => `${selfName}: ${p.text}`);
  return [...finals.map((f) => `${f.name}: ${f.text}`), ...extra].join("\n");
}

/** The signed-in user's id from the self player, or null while unknown/offline. */
export function currentRecoveryUserId(): string | null {
  const net = useNet.getState();
  if (!net.selfId) return null;
  return net.players[net.selfId]?.userId ?? null;
}

// The zone watcher ends the call after the socket has cleared the self player.
// Retain the departing identity for that save, without treating it as online.
let lastKnownUserId = currentRecoveryUserId();

/** Snapshot the binding for a save about to be attempted, at request time. */
export function captureRecoveryBinding(
  zoneId: string,
  sessionId: string | null,
  omittedFinals = 0,
): RecoveryBinding {
  return {
    workspaceId: WORKSPACE_ID,
    userId: currentRecoveryUserId() ?? lastKnownUserId,
    zoneId,
    sessionId,
    omittedFinals,
  };
}

/**
 * True when a known current identity contradicts the binding. An unknown
 * current user (offline, e.g. the socket died with the server that expired
 * the session) is not a contradiction: the copy is kept, not thrown away.
 */
export function isStaleBinding(binding: RecoveryBinding): boolean {
  if (binding.workspaceId !== WORKSPACE_ID) return true;
  const current = currentRecoveryUserId();
  return current !== null && binding.userId !== current;
}

/** The dedupe identity of one session's failures (one entry per binding). */
export function recoveryIdFor(binding: RecoveryBinding): string {
  return [binding.workspaceId, binding.userId ?? "", binding.zoneId, binding.sessionId ?? ""].join("");
}

interface RecoveryState {
  recoveries: RecoveredMeeting[];
  /** Transient "saved" confirmation (room name only, no transcript text). */
  notice: string | null;
  noticeUserId: string | null;
  preserveRecovery(binding: RecoveryBinding, text: string): void;
  updateRecoveryText(id: string, text: string): void;
  discardRecovery(id: string): void;
  setNotice(notice: string | null): void;
  pruneStaleRecoveries(): void;
  resetRecoveries(): void;
}

export const useRecoveries = create<RecoveryState>()((set, get) => ({
  recoveries: [],
  notice: null,
  noticeUserId: null,

  preserveRecovery: (binding, text) => {
    if (text.trim().length === 0) return;
    if (isStaleBinding(binding)) return;
    const id = recoveryIdFor(binding);
    const omittedFinals = binding.omittedFinals ?? 0;
    set((state) => {
      const kept = state.recoveries.filter((entry) => !isStaleBinding(entry));
      const existing = kept.find((entry) => entry.id === id);
      if (existing) {
        // Repeat failure for the same session: still one entry. Follow the
        // latest attempted text only while the user has not edited it; the
        // omission count only ever grows (edits cannot restore lost speech).
        const mergedOmitted = Math.max(existing.omittedFinals, omittedFinals);
        if (existing.text !== existing.originalText) {
          return {
            recoveries: kept.map((entry) =>
              entry.id === id ? { ...entry, omittedFinals: mergedOmitted } : entry,
            ),
          };
        }
        return {
          recoveries: kept.map((entry) =>
            entry.id === id
              ? { ...entry, text, originalText: text, omittedFinals: mergedOmitted }
              : entry,
          ),
        };
      }
      return {
        recoveries: [...kept, { ...binding, omittedFinals, id, text, originalText: text }],
      };
    });
  },

  updateRecoveryText: (id, text) =>
    set((state) => ({
      recoveries: state.recoveries.map((entry) => (entry.id === id ? { ...entry, text } : entry)),
    })),

  discardRecovery: (id) =>
    set((state) => ({ recoveries: state.recoveries.filter((entry) => entry.id !== id) })),

  setNotice: (notice) =>
    set({ notice, noticeUserId: notice === null ? null : currentRecoveryUserId() }),

  pruneStaleRecoveries: () => {
    const { recoveries, notice, noticeUserId } = get();
    const kept = recoveries.filter((entry) => !isStaleBinding(entry));
    const noticeStale =
      notice !== null &&
      isStaleBinding({
        workspaceId: WORKSPACE_ID,
        userId: noticeUserId,
        zoneId: "",
        sessionId: null,
      });
    if (kept.length === recoveries.length && !noticeStale) return;
    set({
      recoveries: kept,
      notice: noticeStale ? null : notice,
      noticeUserId: noticeStale ? null : noticeUserId,
    });
  },

  resetRecoveries: () => set({ recoveries: [], notice: null, noticeUserId: null }),
}));

/** Park a failed save's text under its request-time binding (never auto-submits). */
export function preserveRecovery(binding: RecoveryBinding, text: string): void {
  useRecoveries.getState().preserveRecovery(binding, text);
}

/** Record a review edit so it survives collapse, room changes and unmounts. */
export function updateRecoveryText(id: string, text: string): void {
  useRecoveries.getState().updateRecoveryText(id, text);
}

/** Drop one recovery without saving it. */
export function discardRecovery(id: string): void {
  useRecoveries.getState().discardRecovery(id);
}

/** Drop every recovery (and the saved notice) whose identity no longer matches. */
export function pruneStaleRecoveries(): void {
  useRecoveries.getState().pruneStaleRecoveries();
}

// An identity change (reconnect as another user) clears recoveries bound to
// the previous one, even with no panel mounted. Room walks only change the
// avatar's zone, so they prune nothing.
useNet.subscribe(() => {
  lastKnownUserId = currentRecoveryUserId() ?? lastKnownUserId;
  useRecoveries.getState().pruneStaleRecoveries();
});
