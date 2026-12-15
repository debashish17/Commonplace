import {
  MeetingCreateLiveEnd,
  MeetingCreateTranscript,
  MeetingProcessResult,
  type ProposedChange,
  type RecordKind,
} from "@office/shared";
import type { OfficeApi } from "../../api/types.js";
import { NO_SPEECH_NOTICE, assembleTranscript, type CaptionSegment } from "./assembly.js";

/**
 * "End meeting" and the paste-a-transcript panel (P5-C tasks 2 and 3): both post to
 * `POST /meetings` with the zone, so a captured transcript and pasted text run through
 * the existing extraction pipeline identically. An empty transcript answers with the
 * no-speech notice and creates no meeting.
 *
 * Phase 4A.3 live-end fix: a live end carries the server-issued logical
 * call session id (read from the join token's metadata, see `room.ts`)
 * as the submission's `idempotencyKey`. Two participants ending the same
 * meeting, a retry after a lost response and the last-person-out path
 * therefore present the same key and single-winner through the server's
 * atomic save, while the next logical meeting in the same zone carries
 * a different session id. Pasted transcripts keep their own per-attempt
 * key (or none) and stay independent submissions.
 *
 * Live-recovery fix: newly minted session ids carry a `live:` prefix
 * (minted server-side, carried verbatim here). If that session is gone
 * server-side (restart, expiry, wrong room, no buffered finals) — or its
 * capture was incomplete (V2-3B.2 server bound) — the server rejects the
 * post recoverable (409 `live_session_expired`) instead of saving a
 * possibly partial client copy. That one 409 is ambiguous: it does not
 * prove expiry, so the client presents it neutrally. This module maps
 * that rejection to a recovery result carrying the text the client tried
 * to post, so callers can preserve it for explicit review — nothing is
 * auto-submitted as a pasted transcript.
 *
 * Long-meeting recovery (V2-3B.2): a live transcript can fit the server's
 * 100000-character bound yet exceed the HTTP body's serialized byte bound
 * once multibyte text is encoded. Where the key is a live session key the
 * server is authoritative (it supplants the client's copy with its own
 * finals, or rejects recoverably/no-speech — it never saves the sentinel
 * as a transcript), so `endMeeting` posts the session-only sentinel and
 * retains the original local copy separately in the recovery result.
 * Non-live keys and pasted text are posted exactly as before.
 */

export interface EndMeetingDeps {
  api: Pick<OfficeApi, "processMeeting">;
  refetch?: (kinds: RecordKind[]) => Promise<void>;
}

/**
 * Session-only end marker (Phase 4A.3): posted as the transcript when a
 * participant with a live session captured no local finals (e.g. joined
 * after everyone spoke). The server supplants it with its buffered
 * finals for that session, or answers no-speech when there are none —
 * it is never saved as a transcript. Mirrored in server `routes.ts`
 * (the shared contract is locked, like `NO_SPEECH_NOTICE` here).
 * U+200B survives JS `trim()`, so it passes the shared schema's
 * trimmed-min-1 check while carrying no words.
 */
export const SESSION_ONLY_TRANSCRIPT = "\u200b";

/** The server's no-speech rejection for a supplanted-nothing session end. */
function isNoSpeechRejection(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { status?: unknown; message?: unknown };
  return candidate.status === 400 && candidate.message === NO_SPEECH_NOTICE;
}

/**
 * The live-recovery rejection (mirrored in server `http/routes.ts`, the
 * shared contract being locked): 409 `live_session_expired` when a live
 * session's authoritative finals are gone OR its capture was incomplete.
 * The code is matched when the API error carries one (the HTTP api does);
 * either notice text is the fallback for errors that only surface the
 * message. The server's own wording (kept below for recognition only)
 * must not be shown as proof of expiry — the reason is ambiguous.
 */
export const LIVE_SESSION_EXPIRED_CODE = "live_session_expired";
export const SERVER_LIVE_SESSION_RECOVERY_NOTICE =
  "This live meeting was not saved because its session expired or is no longer available. " +
  "Review the preserved transcript and submit it explicitly if it is complete.";
export const LIVE_SESSION_RECOVERY_NOTICE =
  "This live meeting was not saved by the server. Its session may be unavailable " +
  "or its capture may have been incomplete — the server's reply does not say which. " +
  "Review the preserved copy and submit it explicitly only if you are satisfied it is complete.";

/**
 * Distinct incomplete-capture rejection (V2-3B.2, mirrored in server
 * `http/routes.ts`): the session is known and the caller participates,
 * but capture is provably incomplete (size overflow / sequence gaps).
 * Unlike the ambiguous expired 409, this one says which case happened.
 */
/**
 * End refused locally because final captions could not be confirmed
 * delivered (V2-3B.3 lead correction): nothing was posted, so no
 * partial copy can silently become the record. The preserved copy is
 * parked for explicit review; pressing End again retries the flush.
 */
export const END_FLUSH_UNCONFIRMED_NOTICE =
  "The meeting was not ended: some final captions could not be confirmed delivered to the server, so saving now could lose your last words. " +
  "Review the preserved copy, or press End meeting again to retry sending them.";

export const LIVE_TRANSCRIPT_INCOMPLETE_CODE = "live_transcript_incomplete";
export const LIVE_TRANSCRIPT_INCOMPLETE_NOTICE =
  "This live meeting was not saved because its capture is incomplete. " +
  "Review the preserved transcript and submit it explicitly if it is complete.";

/** Newly minted live session keys (mirrors server `calls/session.ts`). */
export const LIVE_SESSION_KEY_PREFIX = "live:";

export function isLiveSessionKey(key: string): boolean {
  return key.startsWith(LIVE_SESSION_KEY_PREFIX);
}

/**
 * Serialized JSON body bound (bytes) the server accepts: `express.json()`
 * runs with its 100kb default in `apps/server/src/server.ts` (100 * 1024).
 * A transcript under the 100000-character server bound can still exceed
 * this once multibyte characters are encoded as UTF-8.
 */
export const MEETING_JSON_MAX_BYTES = 100 * 1024;

/** UTF-8 byte length of a string (TextEncoder where available). */
export function utf8ByteLength(text: string): number {
  const encoder = (globalThis as { TextEncoder?: typeof TextEncoder }).TextEncoder;
  if (encoder) return new encoder().encode(text).length;
  let bytes = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** Bytes `JSON.stringify` would put on the wire for a meeting payload. */
export function serializedMeetingBytes(payload: {
  zoneId: string;
  transcript: string;
  idempotencyKey?: string;
}): number {
  return utf8ByteLength(JSON.stringify(payload));
}

function isLiveSessionRecovery(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { status?: unknown; code?: unknown; message?: unknown };
  if (candidate.status !== 409) return false;
  return (
    candidate.code === LIVE_SESSION_EXPIRED_CODE ||
    candidate.message === LIVE_SESSION_RECOVERY_NOTICE ||
    candidate.message === SERVER_LIVE_SESSION_RECOVERY_NOTICE
  );
}

function isLiveTranscriptIncomplete(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { status?: unknown; code?: unknown; message?: unknown };
  if (candidate.status !== 409) return false;
  return (
    candidate.code === LIVE_TRANSCRIPT_INCOMPLETE_CODE ||
    (typeof candidate.message === "string" &&
      candidate.message.startsWith(LIVE_TRANSCRIPT_INCOMPLETE_NOTICE))
  );
}

export type TranscriptPostResult =
  | { meetingId: string; proposedChanges: ProposedChange[] }
  | { notice: typeof NO_SPEECH_NOTICE }
  | {
      recoveryNotice:
        | typeof LIVE_SESSION_RECOVERY_NOTICE
        | typeof LIVE_TRANSCRIPT_INCOMPLETE_NOTICE;
      /**
       * The text the client tried to post (empty for a genuine zero-finals
       * sentinel end, which carries no words; the original local copy for
       * an oversized sentinel end). Preserved by callers for explicit
       * review; never auto-submitted.
       */
      recoveredTranscript: string;
    };

export async function postTranscriptAsMeeting(
  deps: EndMeetingDeps,
  input: {
    zoneId: string;
    transcript: string;
    idempotencyKey?: string;
    /**
     * Original local copy retained separately when `transcript` is the
     * session-only sentinel posted in its place for an oversized live end
     * (see `endMeeting`). On a recovery/no-speech rejection this — never
     * the sentinel — is handed back for explicit review. Pasted and
     * ordinary posts never set it.
     */
    recoveryTranscript?: string;
  },
): Promise<TranscriptPostResult> {
  if (input.transcript.trim().length === 0) return { notice: NO_SPEECH_NOTICE };
  const created = MeetingCreateTranscript.parse({
    zoneId: input.zoneId,
    transcript: input.transcript,
    ...(input.idempotencyKey !== undefined ? { idempotencyKey: input.idempotencyKey } : {}),
  });
  let result: MeetingProcessResult;
  try {
    result = MeetingProcessResult.parse(await deps.api.processMeeting(created));
  } catch (error) {
    // A session-only end the server could not supplant (no finals were
    // captured by anyone) is the no-speech case, not a posting failure —
    // unless this browser did capture speech and posted the sentinel only
    // because its copy was oversized: then the original copy (retained
    // separately) is recoverable text, not an empty meeting.
    if (input.transcript === SESSION_ONLY_TRANSCRIPT && isNoSpeechRejection(error)) {
      if (input.recoveryTranscript && input.recoveryTranscript.trim().length > 0) {
        return {
          recoveryNotice: LIVE_SESSION_RECOVERY_NOTICE,
          recoveredTranscript: input.recoveryTranscript,
        };
      }
      return { notice: NO_SPEECH_NOTICE };
    }
    // Distinct incomplete capture (V2-3B.2): the server says capture
    // itself was incomplete — a different, certain notice than the
    // ambiguous expired 409. Same preserve-for-review handling.
    if (isLiveTranscriptIncomplete(error)) {
      return {
        recoveryNotice: LIVE_TRANSCRIPT_INCOMPLETE_NOTICE,
        recoveredTranscript:
          created.transcript === SESSION_ONLY_TRANSCRIPT
            ? (input.recoveryTranscript ?? "")
            : created.transcript,
      };
    }
    // Live recovery: the server saved nothing (its session/finals are
    // gone, or its capture was incomplete). Hand the attempted text back
    // so the caller can preserve it for explicit review instead of losing
    // it — or silently saving a partial copy as the complete record.
    if (isLiveSessionRecovery(error)) {
      return {
        recoveryNotice: LIVE_SESSION_RECOVERY_NOTICE,
        recoveredTranscript:
          created.transcript === SESSION_ONLY_TRANSCRIPT
            ? (input.recoveryTranscript ?? "")
            : created.transcript,
      };
    }
    throw error;
  }
  await deps.refetch?.(["proposed_changes", "meetings"]);
  return { meetingId: result.meetingId, proposedChanges: result.proposedChanges };
}

/**
 * Named live end (V2-3B.2): post `{zoneId, liveEnd:{sessionId}}` with no
 * transcript text, so the server saves its own committed finals (or
 * answers no-speech / recoverable-expired / distinct-incomplete). The
 * local copy is retained only as the recovery text for explicit review
 * when the server saves nothing.
 */
export async function postLiveEndMeeting(
  deps: EndMeetingDeps,
  input: { zoneId: string; sessionId: string; recoveryTranscript?: string },
): Promise<TranscriptPostResult> {
  const created = MeetingCreateLiveEnd.parse({
    zoneId: input.zoneId,
    liveEnd: { sessionId: input.sessionId },
  });
  let result: MeetingProcessResult;
  try {
    result = MeetingProcessResult.parse(await deps.api.processMeeting(created));
  } catch (error) {
    if (isNoSpeechRejection(error)) {
      if (input.recoveryTranscript && input.recoveryTranscript.trim().length > 0) {
        return {
          recoveryNotice: LIVE_SESSION_RECOVERY_NOTICE,
          recoveredTranscript: input.recoveryTranscript,
        };
      }
      return { notice: NO_SPEECH_NOTICE };
    }
    if (isLiveTranscriptIncomplete(error)) {
      return {
        recoveryNotice: LIVE_TRANSCRIPT_INCOMPLETE_NOTICE,
        recoveredTranscript: input.recoveryTranscript ?? "",
      };
    }
    if (isLiveSessionRecovery(error)) {
      return {
        recoveryNotice: LIVE_SESSION_RECOVERY_NOTICE,
        recoveredTranscript: input.recoveryTranscript ?? "",
      };
    }
    throw error;
  }
  await deps.refetch?.(["proposed_changes", "meetings"]);
  return { meetingId: result.meetingId, proposedChanges: result.proposedChanges };
}

/** The paste-a-transcript panel: the no-microphone route, kept for the static demo. */
export async function postPastedTranscript(
  deps: EndMeetingDeps,
  input: { zoneId: string; text: string },
): Promise<TranscriptPostResult> {
  return postTranscriptAsMeeting(deps, { zoneId: input.zoneId, transcript: input.text });
}

/**
 * "End meeting": assemble the call's final segments and post them as the
 * transcript. When `sessionId` is given it becomes the idempotency key
 * verbatim, so every end path for one logical meeting (explicit end by
 * any participant, retry, last-person-out) presents the same key.
 */
export async function endMeeting(
  deps: EndMeetingDeps,
  input: { zoneId: string; segments: readonly CaptionSegment[]; sessionId?: string | null },
): Promise<TranscriptPostResult> {
  const assembled = assembleTranscript(input.segments);
  // Server-issued live sessions (the `live:` prefix minted in
  // `calls/session.ts`) end by name: the tiny payload carries no
  // transcript, so body-size bounds and partial-copy risks vanish, and
  // the server saves its committed finals. Legacy/ephemeral session
  // ids (mock tokens, pre-fix mints) keep the transcript+key path and
  // its sentinel/oversized handling exactly as before.
  if (input.sessionId && isLiveSessionKey(input.sessionId)) {
    return postLiveEndMeeting(deps, {
      zoneId: input.zoneId,
      sessionId: input.sessionId,
      recoveryTranscript: assembled,
    });
  }
  // With a live session, an empty local buffer still ends the meeting:
  // the sentinel asks the server to save from its buffered finals (or
  // answer no-speech). Without a session there is nothing to supplant.
  let transcript = assembled;
  let recoveryTranscript: string | undefined;
  if (assembled.trim().length === 0 && input.sessionId) {
    transcript = SESSION_ONLY_TRANSCRIPT;
  } else if (
    input.sessionId &&
    isLiveSessionKey(input.sessionId) &&
    serializedMeetingBytes({
      zoneId: input.zoneId,
      transcript: assembled,
      idempotencyKey: input.sessionId,
    }) > MEETING_JSON_MAX_BYTES
  ) {
    // Oversized serialized UTF-8: the full copy would be refused by the
    // body bound before the server could supplant it. A live key is the
    // server-authoritative path — it supplants with its own finals,
    // rejects recoverably, or answers no-speech, never saving the
    // sentinel — so post the sentinel and keep the original copy
    // separate for recovery if the server saves nothing. Legacy/absent
    // keys keep posting in full, exactly as before.
    transcript = SESSION_ONLY_TRANSCRIPT;
    recoveryTranscript = assembled;
  }
  return postTranscriptAsMeeting(deps, {
    zoneId: input.zoneId,
    transcript,
    ...(input.sessionId ? { idempotencyKey: input.sessionId } : {}),
    ...(recoveryTranscript !== undefined ? { recoveryTranscript } : {}),
  });
}
