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
 * Send one recognizer segment over the office room as `caption_send`. Blank text is
 * dropped (false) so interim cleanups never reach the server; anything else is parsed
 * with the shared schema before it goes on the wire.
 */
export function sendCaption(room: CaptionSenderRoom, text: string, final: boolean): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return false;
  const payload = CaptionSend.parse({ text: trimmed, final, ts: Date.now() });
  room.send(CLIENT_MESSAGE.captionSend, payload);
  if (final) acceptedFinal += 1;
  else acceptedInterim += 1;
  return true;
}
