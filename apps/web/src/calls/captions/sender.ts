import { CaptionSend, CLIENT_MESSAGE } from "@office/shared";

/** The room surface captions need; the office room satisfies it structurally. */
export interface CaptionSenderRoom {
  send(type: string, message: unknown): void;
}

/**
 * Monotonic accepted-send counters (V2-3B.1 second-speaker follow-up): segments
 * that passed sender validation (non-blank after trim, schema-parsed) and were
 * handed to the room socket, by finality, for the page's lifetime. This is
 * deliberately distinct from recognizer segments reaching the send path:
 * empty results count there but never here, and never reach the server.
 * Counts only — never text.
 */
let acceptedInterim = 0;
let acceptedFinal = 0;

/** Snapshot of the monotonic accepted-send counters (see above). */
export function acceptedSendCounts(): { acceptedInterim: number; acceptedFinal: number } {
  return { acceptedInterim, acceptedFinal };
}

/**
 * Interim throttle (V2-3B resume diagnosis): the server rate-limits
 * `caption_send` per client (30/s shared across interims and finals) and
 * DROPS over-budget segments — including finals unlucky enough to land in
 * an interim flood at a burst end (sandbox-instrumented, 14 Dec 2026:
 * `rateLimitedFinal` observed twice, each after a run of dropped interims).
 * Finals are the record and must never starve: they always send
 * immediately. Interims are ephemeral hypotheses, so they are spaced to at
 * most one per 125ms (8/s) and excess ones are dropped here instead of
 * consuming the budget the final needs. Dropped interims do not count as
 * accepted sends. The server limiter stays as the safeguard.
 */
export const INTERIM_MIN_INTERVAL_MS = 125;
let lastInterimSentAt = Number.NEGATIVE_INFINITY;

/**
 * Send one recognizer segment over the office room as `caption_send`. Blank text is
 * dropped (false) so interim cleanups never reach the server; anything else is parsed
 * with the shared schema before it goes on the wire.
 */
export function sendCaption(room: CaptionSenderRoom, text: string, final: boolean): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return false;
  const now = Date.now();
  if (!final) {
    if (now - lastInterimSentAt < INTERIM_MIN_INTERVAL_MS) return false;
    lastInterimSentAt = now;
  }
  const payload = CaptionSend.parse({ text: trimmed, final, ts: now });
  room.send(CLIENT_MESSAGE.captionSend, payload);
  if (final) acceptedFinal += 1;
  else acceptedInterim += 1;
  return true;
}
