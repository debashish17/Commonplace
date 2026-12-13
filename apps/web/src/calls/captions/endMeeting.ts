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

export type TranscriptPostResult =
  | { meetingId: string; proposedChanges: ProposedChange[] }
  | { notice: typeof NO_SPEECH_NOTICE };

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
