import {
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
 * server-side (restart, expiry, wrong room, no buffered finals) the
 * server rejects the post recoverable (409 `live_session_expired`)
 * instead of saving a possibly partial client copy. This module maps
 * that rejection to a recovery result carrying the text the client
 * tried to post, so callers can preserve it for explicit review —
 * nothing is auto-submitted as a pasted transcript.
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
 * shared contract being locked): 409 `live_session_expired` with this
 * notice when a live session's authoritative finals are gone. The code
 * is matched when the API error carries one (the HTTP api does); the
 * notice text is the fallback for errors that only surface the message.
 */
export const LIVE_SESSION_EXPIRED_CODE = "live_session_expired";
export const LIVE_SESSION_RECOVERY_NOTICE =
  "This live meeting was not saved because its session expired or is no longer available. " +
  "Review the preserved transcript and submit it explicitly if it is complete.";

function isLiveSessionRecovery(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { status?: unknown; code?: unknown; message?: unknown };
  if (candidate.status !== 409) return false;
  return (
    candidate.code === LIVE_SESSION_EXPIRED_CODE ||
    candidate.message === LIVE_SESSION_RECOVERY_NOTICE
  );
}

export type TranscriptPostResult =
  | { meetingId: string; proposedChanges: ProposedChange[] }
  | { notice: typeof NO_SPEECH_NOTICE }
  | {
      recoveryNotice: typeof LIVE_SESSION_RECOVERY_NOTICE;
      /**
       * The text the client tried to post (empty for a session-only
       * sentinel end, which carries no words). Preserved by callers
       * for explicit review; never auto-submitted.
       */
      recoveredTranscript: string;
    };

export async function postTranscriptAsMeeting(
  deps: EndMeetingDeps,
  input: { zoneId: string; transcript: string; idempotencyKey?: string },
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
    // captured by anyone) is the no-speech case, not a posting failure.
    if (input.transcript === SESSION_ONLY_TRANSCRIPT && isNoSpeechRejection(error)) {
      return { notice: NO_SPEECH_NOTICE };
    }
    // Live recovery: the server's authoritative session/finals are gone
    // and it saved nothing. Hand the attempted text back so the caller
    // can preserve it for explicit review instead of losing it — or
    // silently saving a partial copy as the complete record.
    if (isLiveSessionRecovery(error)) {
      return {
        recoveryNotice: LIVE_SESSION_RECOVERY_NOTICE,
        recoveredTranscript:
          created.transcript === SESSION_ONLY_TRANSCRIPT ? "" : created.transcript,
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
  // With a live session, an empty local buffer still ends the meeting:
  // the sentinel asks the server to save from its buffered finals (or
  // answer no-speech). Without a session there is nothing to supplant.
  const transcript =
    assembled.trim().length === 0 && input.sessionId ? SESSION_ONLY_TRANSCRIPT : assembled;
  return postTranscriptAsMeeting(deps, {
    zoneId: input.zoneId,
    transcript,
    ...(input.sessionId ? { idempotencyKey: input.sessionId } : {}),
  });
}
