import { describe, expect, it, vi } from "vitest";
import type { MeetingProcessResult, ProposedChange } from "@office/shared";
import { NO_SPEECH_NOTICE } from "./assembly.js";
import {
  LIVE_SESSION_EXPIRED_CODE,
  LIVE_SESSION_RECOVERY_NOTICE,
  LIVE_TRANSCRIPT_INCOMPLETE_CODE,
  LIVE_TRANSCRIPT_INCOMPLETE_NOTICE,
  MEETING_JSON_MAX_BYTES,
  SESSION_ONLY_TRANSCRIPT,
  endMeeting,
  postPastedTranscript,
  postTranscriptAsMeeting,
  serializedMeetingBytes,
  utf8ByteLength,
} from "./endMeeting.js";

// The server's current 409 wording (mirrored in `apps/server/src/http/routes.ts`):
// the client must still recognise it, but must not present it as proof of expiry,
// because the same 409 also covers incomplete capture.
const SERVER_LIVE_RECOVERY_NOTICE =
  "This live meeting was not saved because its session expired or is no longer available. " +
  "Review the preserved transcript and submit it explicitly if it is complete.";

const CHANGE: ProposedChange = {
  id: "ac0e0020-0020-4020-8020-000000000020",
  type: "task_create",
  status: "pending",
  targetId: null,
  before: null,
  after: { title: "Notify Acme of new date" },
  needsReview: false,
  sourceMeetingId: "ac0e0030-0030-4030-8030-000000000030",
};

function result(): MeetingProcessResult {
  return { meetingId: CHANGE.sourceMeetingId, proposedChanges: [CHANGE] };
}

function deps() {
  return {
    api: { processMeeting: vi.fn(async () => result()) },
    refetch: vi.fn(async () => undefined),
  };
}

describe("endMeeting", () => {
  it("posts the assembled transcript with the zone and refreshes the drawer", async () => {
    const d = deps();
    const posted = await endMeeting(d, {
      zoneId: "acme_room",
      segments: [
        { name: "Maya", text: "go-live moves", ts: 1 },
        { name: "Arjun", text: "i will take it", ts: 2 },
      ],
    });

    expect(posted).toEqual({ meetingId: CHANGE.sourceMeetingId, proposedChanges: [CHANGE] });
    expect(d.api.processMeeting).toHaveBeenCalledWith({
      zoneId: "acme_room",
      transcript: "Maya: go-live moves\nArjun: i will take it",
    });
    expect(d.refetch).toHaveBeenCalledWith(["proposed_changes", "meetings"]);
  });

  it("reports no speech instead of creating a meeting from an empty buffer", async () => {
    const d = deps();
    expect(await endMeeting(d, { zoneId: "acme_room", segments: [] })).toEqual({
      notice: NO_SPEECH_NOTICE,
    });
    expect(d.api.processMeeting).not.toHaveBeenCalled();
    expect(d.refetch).not.toHaveBeenCalled();
  });

  it("posts the shared session id as the idempotency key for a live end", async () => {
    const d = deps();
    await endMeeting(d, {
      zoneId: "acme_room",
      segments: [{ name: "Maya", text: "hi", ts: 1 }],
      sessionId: "11111111-1111-4111-8111-111111111111",
    });
    expect(d.api.processMeeting).toHaveBeenCalledWith({
      zoneId: "acme_room",
      transcript: "Maya: hi",
      idempotencyKey: "11111111-1111-4111-8111-111111111111",
    });
  });

  it("two participants with the same session share one key; the next session differs even with identical words", async () => {
    const segments = [{ name: "Maya", text: "same words", ts: 1 }];
    const first = deps();
    const second = deps();
    await endMeeting(first, { zoneId: "acme_room", segments, sessionId: "session-shared" });
    await endMeeting(second, { zoneId: "acme_room", segments, sessionId: "session-shared" });
    const later = deps();
    await endMeeting(later, { zoneId: "acme_room", segments, sessionId: "session-next" });

    const expected = {
      zoneId: "acme_room",
      transcript: "Maya: same words",
      idempotencyKey: "session-shared",
    };
    expect(first.api.processMeeting).toHaveBeenCalledWith(expected);
    expect(second.api.processMeeting).toHaveBeenCalledWith(expected);
    expect(later.api.processMeeting).toHaveBeenCalledWith({
      ...expected,
      idempotencyKey: "session-next",
    });
  });

  it("a zero-finals participant with a session posts the sentinel so the server saves its buffered finals", async () => {
    const d = deps();
    const posted = await endMeeting(d, {
      zoneId: "acme_room",
      segments: [],
      sessionId: "session-zero-1",
    });
    expect(posted).toEqual({ meetingId: CHANGE.sourceMeetingId, proposedChanges: [CHANGE] });
    expect(d.api.processMeeting).toHaveBeenCalledWith({
      zoneId: "acme_room",
      transcript: SESSION_ONLY_TRANSCRIPT,
      idempotencyKey: "session-zero-1",
    });
  });

  it("maps the server no-speech rejection of a sentinel end back to the notice", async () => {
    const error = Object.assign(new Error(NO_SPEECH_NOTICE), { status: 400 });
    const d = {
      api: { processMeeting: vi.fn(async () => { throw error; }) },
      refetch: vi.fn(async () => undefined),
    };
    expect(await endMeeting(d, { zoneId: "acme_room", segments: [], sessionId: "session-zero-2" }))
      .toEqual({ notice: NO_SPEECH_NOTICE });
    expect(d.refetch).not.toHaveBeenCalled();
  });

  it("posts a newly minted live-prefixed session as the named live end (no transcript text)", async () => {
    const d = deps();
    const sessionId = "live:11111111-1111-4111-8111-111111111111";
    await endMeeting(d, {
      zoneId: "acme_room",
      segments: [{ name: "Maya", text: "hi", ts: 1 }],
      sessionId,
    });
    expect(d.api.processMeeting).toHaveBeenCalledWith({
      zoneId: "acme_room",
      liveEnd: { sessionId },
    });
  });

  it("maps the distinct incomplete rejection to its own notice with the local copy preserved", async () => {
    const error = Object.assign(
      new Error(`${LIVE_TRANSCRIPT_INCOMPLETE_NOTICE} (kept 2 segments, 1 refused for size, 0 missing sequence gaps).`),
      { status: 409, code: LIVE_TRANSCRIPT_INCOMPLETE_CODE },
    );
    const d = {
      api: { processMeeting: vi.fn(async () => { throw error; }) },
      refetch: vi.fn(async () => undefined),
    };
    const posted = await endMeeting(d, {
      zoneId: "acme_room",
      segments: [{ name: "Maya", text: "hi", ts: 1 }],
      sessionId: "live:99999999-9999-4999-8999-999999999999",
    });
    expect(posted).toEqual({
      recoveryNotice: LIVE_TRANSCRIPT_INCOMPLETE_NOTICE,
      recoveredTranscript: "Maya: hi",
    });
    expect(d.refetch).not.toHaveBeenCalled();
  });

  it("maps a live-session recovery rejection back with the attempted text preserved", async () => {
    const error = Object.assign(new Error(LIVE_SESSION_RECOVERY_NOTICE), {
      status: 409,
      code: LIVE_SESSION_EXPIRED_CODE,
    });
    const d = {
      api: { processMeeting: vi.fn(async () => { throw error; }) },
      refetch: vi.fn(async () => undefined),
    };
    const posted = await endMeeting(d, {
      zoneId: "acme_room",
      segments: [
        { name: "Maya", text: "go-live moves", ts: 1 },
        { name: "Arjun", text: "i will take it", ts: 2 },
      ],
      sessionId: "live:22222222-2222-4222-8222-222222222222",
    });
    expect(posted).toEqual({
      recoveryNotice: LIVE_SESSION_RECOVERY_NOTICE,
      recoveredTranscript: "Maya: go-live moves\nArjun: i will take it",
    });
    // Recovery is not a save: no refetch, and nothing re-posts the text.
    expect(d.refetch).not.toHaveBeenCalled();
    expect(d.api.processMeeting).toHaveBeenCalledTimes(1);
  });

  it("recognises the recovery rejection by its notice when no code is carried", async () => {
    const error = Object.assign(new Error(LIVE_SESSION_RECOVERY_NOTICE), { status: 409 });
    const d = {
      api: { processMeeting: vi.fn(async () => { throw error; }) },
      refetch: vi.fn(async () => undefined),
    };
    expect(
      await endMeeting(d, {
        zoneId: "acme_room",
        segments: [{ name: "Maya", text: "hi", ts: 1 }],
        sessionId: "live:33333333-3333-4333-8333-333333333333",
      }),
    ).toEqual({
      recoveryNotice: LIVE_SESSION_RECOVERY_NOTICE,
      recoveredTranscript: "Maya: hi",
    });
  });

  it("a sentinel end rejected as recovery carries no recoverable text", async () => {
    const error = Object.assign(new Error(LIVE_SESSION_RECOVERY_NOTICE), {
      status: 409,
      code: LIVE_SESSION_EXPIRED_CODE,
    });
    const d = {
      api: { processMeeting: vi.fn(async () => { throw error; }) },
      refetch: vi.fn(async () => undefined),
    };
    expect(
      await endMeeting(d, {
        zoneId: "acme_room",
        segments: [],
        sessionId: "live:44444444-4444-4444-8444-444444444444",
      }),
    ).toEqual({
      recoveryNotice: LIVE_SESSION_RECOVERY_NOTICE,
      recoveredTranscript: "",
    });
    expect(d.refetch).not.toHaveBeenCalled();
  });

  it("presents the ambiguous 409 neutrally and still recognises the server's current wording", async () => {
    expect(LIVE_SESSION_RECOVERY_NOTICE).not.toContain("session expired");
    expect(LIVE_SESSION_RECOVERY_NOTICE).toContain("may be unavailable");
    expect(LIVE_SESSION_RECOVERY_NOTICE).toContain("may have been incomplete");
    const error = Object.assign(new Error(SERVER_LIVE_RECOVERY_NOTICE), { status: 409 });
    const d = {
      api: { processMeeting: vi.fn(async () => { throw error; }) },
      refetch: vi.fn(async () => undefined),
    };
    expect(
      await endMeeting(d, {
        zoneId: "acme_room",
        segments: [{ name: "Maya", text: "hi", ts: 1 }],
        sessionId: "live:55555555-5555-4555-8555-555555555555",
      }),
    ).toEqual({
      recoveryNotice: LIVE_SESSION_RECOVERY_NOTICE,
      recoveredTranscript: "Maya: hi",
    });
  });

  it("counts serialized UTF-8 bytes, not characters, against the meeting body bound", () => {
    expect(utf8ByteLength("abc")).toBe(3);
    expect(utf8ByteLength("é")).toBe(2);
    expect(utf8ByteLength("😀")).toBe(4);
    expect(utf8ByteLength("é😀a")).toBe(7);
    const transcript = `Maya: ${"é".repeat(60_000)}`;
    // Under the server's 100,000-character bound, over the serialized byte bound.
    expect(transcript.length).toBeLessThan(100_000);
    expect(
      serializedMeetingBytes({ zoneId: "acme_room", transcript, idempotencyKey: "live:x" }),
    ).toBeGreaterThan(MEETING_JSON_MAX_BYTES);
  });

  it("posts the named live end instead of an oversized multibyte live transcript", async () => {
    const d = deps();
    const sessionId = "live:66666666-6666-4666-8666-666666666666";
    const posted = await endMeeting(d, {
      zoneId: "acme_room",
      segments: [{ name: "Maya", text: "é".repeat(60_000), ts: 1 }],
      sessionId,
    });
    expect(posted).toEqual({ meetingId: CHANGE.sourceMeetingId, proposedChanges: [CHANGE] });
    // The named end carries no transcript text, so body-size bounds never apply.
    expect(d.api.processMeeting).toHaveBeenCalledWith({
      zoneId: "acme_room",
      liveEnd: { sessionId },
    });
  });

  it("retains the original copy separately when an oversized live end is rejected recoverably", async () => {
    const error = Object.assign(new Error(SERVER_LIVE_RECOVERY_NOTICE), {
      status: 409,
      code: LIVE_SESSION_EXPIRED_CODE,
    });
    const d = {
      api: { processMeeting: vi.fn(async () => { throw error; }) },
      refetch: vi.fn(async () => undefined),
    };
    const original = `Maya: ${"é".repeat(60_000)}`;
    const posted = await endMeeting(d, {
      zoneId: "acme_room",
      segments: [{ name: "Maya", text: "é".repeat(60_000), ts: 1 }],
      sessionId: "live:77777777-7777-4777-8777-777777777777",
    });
    expect(d.api.processMeeting).toHaveBeenCalledWith({
      zoneId: "acme_room",
      liveEnd: { sessionId: "live:77777777-7777-4777-8777-777777777777" },
    });
    expect(posted).toEqual({
      recoveryNotice: LIVE_SESSION_RECOVERY_NOTICE,
      recoveredTranscript: original,
    });
    expect(d.refetch).not.toHaveBeenCalled();
  });

  it("retains the original copy when the server answers an oversized live end as no-speech", async () => {
    // An unknown/empty live session answers the sentinel with the no-speech
    // rejection, but this browser did capture speech: the original copy is
    // kept for explicit review instead of being reported as an empty meeting.
    const error = Object.assign(new Error(NO_SPEECH_NOTICE), { status: 400 });
    const d = {
      api: { processMeeting: vi.fn(async () => { throw error; }) },
      refetch: vi.fn(async () => undefined),
    };
    const original = `Maya: ${"é".repeat(60_000)}`;
    expect(
      await endMeeting(d, {
        zoneId: "acme_room",
        segments: [{ name: "Maya", text: "é".repeat(60_000), ts: 1 }],
        sessionId: "live:88888888-8888-4888-8888-888888888888",
      }),
    ).toEqual({
      recoveryNotice: LIVE_SESSION_RECOVERY_NOTICE,
      recoveredTranscript: original,
    });
  });

  it("posts an oversized transcript in full when the key is not a live session key", async () => {
    const d = deps();
    const transcript = `Maya: ${"é".repeat(60_000)}`;
    await endMeeting(d, {
      zoneId: "acme_room",
      segments: [{ name: "Maya", text: "é".repeat(60_000), ts: 1 }],
      sessionId: "legacy-session-1",
    });
    expect(d.api.processMeeting).toHaveBeenCalledWith({
      zoneId: "acme_room",
      transcript,
      idempotencyKey: "legacy-session-1",
    });
  });

  it("works without a refetch hook", async () => {
    const d = deps();
    const posted = await endMeeting(
      { api: d.api },
      { zoneId: "acme_room", segments: [{ name: "Maya", text: "hi", ts: 1 }] },
    );
    expect(posted).toEqual({ meetingId: CHANGE.sourceMeetingId, proposedChanges: [CHANGE] });
  });
});

describe("postTranscriptAsMeeting", () => {
  it("posts pasted text through the same pipeline", async () => {
    const d = deps();
    const posted = await postTranscriptAsMeeting(d, {
      zoneId: "acme_room",
      transcript: "Maya: go-live moves to 22 Nov",
    });
    expect(posted).toEqual({ meetingId: CHANGE.sourceMeetingId, proposedChanges: [CHANGE] });
    expect(d.api.processMeeting).toHaveBeenCalledWith({
      zoneId: "acme_room",
      transcript: "Maya: go-live moves to 22 Nov",
    });
  });

  it("posts an oversized pasted transcript unchanged (no sentinel substitution)", async () => {
    const d = deps();
    const text = `Maya: ${"é".repeat(60_000)}`;
    await postPastedTranscript(d, { zoneId: "acme_room", text });
    expect(d.api.processMeeting).toHaveBeenCalledWith({ zoneId: "acme_room", transcript: text });
  });

  it("reports no speech for blank text and rejects an empty zone", async () => {
    const d = deps();
    expect(await postPastedTranscript(d, { zoneId: "acme_room", text: "   \n  " })).toEqual({
      notice: NO_SPEECH_NOTICE,
    });
    expect(d.api.processMeeting).not.toHaveBeenCalled();
    await expect(postTranscriptAsMeeting(d, { zoneId: "", transcript: "hi" })).rejects.toThrow();
  });
});
