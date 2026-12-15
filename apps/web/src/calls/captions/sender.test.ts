import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  acceptedSendCounts,
  announceCaptionSession,
  flushPendingCaptions,
  handleCaptionAck,
  pendingCaptionCounts,
  resetCaptionSenderForTests,
  retryPendingCaptions,
  sendCaption,
  setCaptionSessionContext,
} from "./sender.js";

describe("sendCaption", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("throttles interim floods but never delays or drops finals", () => {
    // Regression (V2-3B resume diagnosis): the server drops over-budget
    // caption_sends including finals in interim floods. The sender must
    // space interims and always let finals through immediately. This test
    // runs first in the file so the module throttle state starts clean.
    const room = { send: vi.fn() };
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const base = acceptedSendCounts();

    expect(sendCaption(room, "i", false)).toBe(true); // first interim
    now += 50;
    expect(sendCaption(room, "i2", false)).toBe(false); // inside 125ms window: dropped here
    expect(sendCaption(room, "i final words", true)).toBe(true); // final never throttled
    now += 74; // 124ms after the sent interim
    expect(sendCaption(room, "i3", false)).toBe(false);
    now += 1; // exactly 125ms
    expect(sendCaption(room, "i4", false)).toBe(true);
    now += 10;
    expect(sendCaption(room, "another final", true)).toBe(true);

    const after = acceptedSendCounts();
    expect(after.acceptedInterim - base.acceptedInterim).toBe(2);
    expect(after.acceptedFinal - base.acceptedFinal).toBe(2);
    expect(room.send).toHaveBeenCalledTimes(4);
  });
  it("sends trimmed text as caption_send with a timestamp", () => {
    const room = { send: vi.fn() };
    const before = Date.now();
    expect(sendCaption(room, "  moving go-live  ", true)).toBe(true);
    expect(room.send).toHaveBeenCalledTimes(1);
    const [type, payload] = room.send.mock.calls[0] as [string, Record<string, unknown>];
    expect(type).toBe("caption_send");
    expect(payload["text"]).toBe("moving go-live");
    expect(payload["final"]).toBe(true);
    expect(typeof payload["ts"]).toBe("number");
    expect((payload["ts"] as number) >= before).toBe(true);
  });

  it("sends interim segments as non-final", () => {
    const room = { send: vi.fn() };
    expect(sendCaption(room, "moving go-", false)).toBe(true);
    expect(room.send.mock.calls[0][1]).toMatchObject({ final: false });
  });

  it("drops blank text without touching the room", () => {
    const room = { send: vi.fn() };
    expect(sendCaption(room, "   ", true)).toBe(false);
    expect(room.send).not.toHaveBeenCalled();
  });

  it("counts accepted sends monotonically and never counts dropped blanks (scoped suite follows)", () => {
    // Follow-up distinction (lead review of d978327): recognizer segments
    // handed to the send path include empty results; only validated,
    // socket-bound segments may count as accepted (server-bound).
    const room = { send: vi.fn() };
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    now += 1000; // clear the throttle window left by earlier tests
    const base = acceptedSendCounts();
    expect(sendCaption(room, "moving go-", false)).toBe(true);
    now += 1000;
    expect(sendCaption(room, "moving go-live", true)).toBe(true);
    expect(sendCaption(room, "   ", true)).toBe(false);
    expect(sendCaption(room, "", false)).toBe(false);
    const after = acceptedSendCounts();
    expect(after.acceptedInterim - base.acceptedInterim).toBe(1);
    expect(after.acceptedFinal - base.acceptedFinal).toBe(1);
  });
});

describe("scoped durable sending (V2-3B.2)", () => {
  afterEach(() => {
    resetCaptionSenderForTests();
    vi.restoreAllMocks();
  });

  // The legacy suite's mocked clocks leave the interim throttle armed in
  // the future; reset sender state (incl. throttle) before each case.
  beforeEach(() => {
    resetCaptionSenderForTests();
  });

  function payloads(room: { send: ReturnType<typeof vi.fn> }): Record<string, unknown>[] {
    return room.send.mock.calls.map((c) => c[1] as Record<string, unknown>);
  }

  it("shares one segment id across interim->final and increments clientSeq per utterance", () => {
    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:s1", trackId: "track-a" });
    expect(sendCaption(room, "moving go-", false)).toBe(true);
    expect(sendCaption(room, "moving go-live", true)).toBe(true);
    // Genuine repeat: same words, new segment + next seq.
    expect(sendCaption(room, "moving go-live", true)).toBe(true);
    const [interim, final1, repeat] = payloads(room);
    expect(interim).toMatchObject({
      final: false, sessionId: "live:s1", trackId: "track-a", clientSeq: 1,
    });
    expect(final1["segmentId"]).toBe(interim["segmentId"]);
    expect(final1).toMatchObject({ final: true, clientSeq: 1 });
    expect(repeat).toMatchObject({ final: true, clientSeq: 2 });
    expect(repeat["segmentId"]).not.toBe(final1["segmentId"]);
  });

  it("retries an unacknowledged final with the identical payload, bounded, then drops", () => {
    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:s1", trackId: "track-a" });
    expect(sendCaption(room, "durable words", true)).toBe(true);
    expect(pendingCaptionCounts().pending).toBe(1);
    const firstPayload = payloads(room)[0];

    expect(retryPendingCaptions(room)).toBe(1); // attempt 2
    expect(retryPendingCaptions(room)).toBe(1); // attempt 3 (max)
    expect(payloads(room)[1]).toEqual(firstPayload);
    expect(payloads(room)[2]).toEqual(firstPayload);
    expect(retryPendingCaptions(room)).toBe(0); // exhausted: dropped
    expect(pendingCaptionCounts()).toMatchObject({ pending: 0, droppedPending: 1 });
  });

  it("an ack clears the pending retry; a session switch discards stale pending", () => {
    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:s1", trackId: "track-a" });
    sendCaption(room, "words", true);
    const segmentId = payloads(room)[0]["segmentId"] as string;
    handleCaptionAck({ sessionId: "live:s1", segmentId, status: "stored", serverSeq: 4 });
    expect(pendingCaptionCounts().pending).toBe(0);
    expect(retryPendingCaptions(room)).toBe(0);

    sendCaption(room, "stale words", true);
    expect(pendingCaptionCounts().pending).toBe(1);
    setCaptionSessionContext({ sessionId: "live:s2", trackId: "track-a" });
    expect(pendingCaptionCounts().pending).toBe(0);
    expect(sendCaption(room, "fresh words", true)).toBe(true);
    expect(payloads(room).at(-1)).toMatchObject({ sessionId: "live:s2", clientSeq: 1 });
  });

  it("flushPendingCaptions resends pending finals and resolves on ack (V2-3B.3)", async () => {
    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:s1", trackId: "track-a" });
    sendCaption(room, "just before end", true);
    const segmentId = payloads(room)[0]["segmentId"] as string;

    const flushing = flushPendingCaptions({ sessionId: "live:s1", timeoutMs: 1000 });
    // The flush resend went out synchronously with the identical payload.
    expect(room.send).toHaveBeenCalledTimes(2);
    expect(payloads(room)[1]).toEqual(payloads(room)[0]);

    handleCaptionAck({ sessionId: "live:s1", segmentId, status: "stored", serverSeq: 1 });
    await expect(flushing).resolves.toEqual({ flushed: 1, remaining: 0 });
  });

  it("flushPendingCaptions resolves immediately when nothing is pending (V2-3B.3)", async () => {
    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:s1", trackId: "track-a" });
    await expect(flushPendingCaptions({ sessionId: "live:s1" })).resolves.toEqual({
      flushed: 0,
      remaining: 0,
    });
    expect(room.send).not.toHaveBeenCalled();
  });

  it("flushPendingCaptions reports the unacked remainder at the bound (V2-3B.3)", async () => {
    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:s1", trackId: "track-a" });
    sendCaption(room, "no ack coming", true);
    await expect(
      flushPendingCaptions({ sessionId: "live:s1", timeoutMs: 30 }),
    ).resolves.toEqual({ flushed: 1, remaining: 1 });
  });

  it("an ack after the pending entry was fenced still completes the flush (V2-3B.3)", async () => {
    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:s1", trackId: "track-a" });
    sendCaption(room, "fenced mid-flush", true);
    const segmentId = payloads(room)[0]["segmentId"] as string;
    const flushing = flushPendingCaptions({ sessionId: "live:s1", timeoutMs: 1000 });
    // The drained announcement fences new sends; the commit ack for
    // the already-sent final must still resolve the waiter instead of
    // leaving End waiting for the full bound.
    announceCaptionSession("live:s1", "drained");
    handleCaptionAck({ sessionId: "live:s1", segmentId, status: "duplicate", serverSeq: 2 });
    await expect(flushing).resolves.toEqual({ flushed: 1, remaining: 0 });
  });

  it("drained retains pending finals for flushing but fences new sends (lead correction)", async () => {
    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:s1", trackId: "track-a" });
    sendCaption(room, "peer last line", true);
    const segmentId = payloads(room)[0]["segmentId"] as string;

    announceCaptionSession("live:s1", "drained");
    // Pending retained (not cleared), new sends fenced.
    expect(pendingCaptionCounts().pending).toBe(1);
    expect(sendCaption(room, "too late", true)).toBe(false);

    // The peer drain flush resends the identical payload after drained…
    const flushing = flushPendingCaptions({ sessionId: "live:s1", timeoutMs: 1000 });
    expect(room.send).toHaveBeenCalledTimes(2);
    expect(payloads(room)[1]).toEqual(payloads(room)[0]);
    // …and its ack completes the flush with nothing remaining.
    handleCaptionAck({ sessionId: "live:s1", segmentId, status: "stored", serverSeq: 3 });
    await expect(flushing).resolves.toEqual({ flushed: 1, remaining: 0 });
    expect(pendingCaptionCounts().pending).toBe(0);
  });

  it("explicit capture restart for the same session lifts a drained fence (lead correction)", () => {
    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:s1", trackId: "track-a" });
    sendCaption(room, "before drain", true);
    announceCaptionSession("live:s1", "drained");
    expect(sendCaption(room, "fenced", true)).toBe(false);
    // User resumes capture explicitly (same session): fence lifted.
    setCaptionSessionContext({ sessionId: "live:s1", trackId: "track-a" });
    expect(sendCaption(room, "after resume", true)).toBe(true);
  });

  it("negative acks never confirm delivery: pending retained, flush unresolved (lead correction)", async () => {
    for (const status of ["rejected", "overflow", "conflict", "unscoped"] as const) {
      resetCaptionSenderForTests();
      const room = { send: vi.fn() };
      setCaptionSessionContext({ sessionId: "live:s1", trackId: "track-a" });
      sendCaption(room, "must survive", true);
      const segmentId = payloads(room)[0]["segmentId"] as string;
      const before = pendingCaptionCounts().negativeAcks;

      const flushing = flushPendingCaptions({ sessionId: "live:s1", timeoutMs: 40 });
      handleCaptionAck({
        sessionId: "live:s1",
        segmentId,
        trackId: "track-a",
        clientSeq: 1,
        status,
        reason: "test",
      });
      await expect(flushing).resolves.toEqual({ flushed: 1, remaining: 1 });
      expect(pendingCaptionCounts().pending).toBe(1);
      expect(pendingCaptionCounts().negativeAcks).toBe(before + 1);

      // Recoverable: a retry flush + the matching stored ack confirms.
      const retry = flushPendingCaptions({ sessionId: "live:s1", timeoutMs: 1000 });
      handleCaptionAck({
        sessionId: "live:s1",
        segmentId,
        trackId: "track-a",
        clientSeq: 1,
        status: "stored",
        serverSeq: 7,
      });
      await expect(retry).resolves.toEqual({ flushed: 1, remaining: 0 });
      expect(pendingCaptionCounts().pending).toBe(0);
    }
  });

  it("acks with mismatched session/track/sequence never confirm delivery (lead correction)", async () => {
    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:s1", trackId: "track-a" });
    sendCaption(room, "scoped words", true);
    const segmentId = payloads(room)[0]["segmentId"] as string;

    const flushing = flushPendingCaptions({ sessionId: "live:s1", timeoutMs: 40 });
    handleCaptionAck({ sessionId: "live:other", segmentId, trackId: "track-a", clientSeq: 1, status: "stored", serverSeq: 1 });
    handleCaptionAck({ sessionId: "live:s1", segmentId, trackId: "track-b", clientSeq: 1, status: "stored", serverSeq: 1 });
    handleCaptionAck({ sessionId: "live:s1", segmentId, trackId: "track-a", clientSeq: 99, status: "stored", serverSeq: 1 });
    await expect(flushing).resolves.toEqual({ flushed: 1, remaining: 1 });
    expect(pendingCaptionCounts().pending).toBe(1);

    // The fully matching stored ack confirms.
    handleCaptionAck({ sessionId: "live:s1", segmentId, trackId: "track-a", clientSeq: 1, status: "duplicate", serverSeq: 1 });
    expect(pendingCaptionCounts().pending).toBe(0);
  });

  it("a throwing room during flush reports remaining, never zero (lead correction)", async () => {
    let sends = 0;
    const room = {
      send: vi.fn(() => {
        sends += 1;
        if (sends > 1) throw new Error("socket gone");
      }),
    };
    setCaptionSessionContext({ sessionId: "live:s1", trackId: "track-a" });
    expect(sendCaption(room, "words with dead room", true)).toBe(true);
    // The flush resend throws: flushed stays 0 and remaining is the
    // unconfirmed count — a flush exception can never read as success.
    await expect(
      flushPendingCaptions({ sessionId: "live:s1", timeoutMs: 30 }),
    ).resolves.toEqual({ flushed: 0, remaining: 1 });
    expect(pendingCaptionCounts().pending).toBe(1);
  });

  it("drops every send once its session is announced closed", () => {
    const room = { send: vi.fn() };
    setCaptionSessionContext({ sessionId: "live:s1", trackId: "track-a" });
    expect(sendCaption(room, "before close", true)).toBe(true);
    announceCaptionSession("live:s1", "closed");
    expect(sendCaption(room, "after close", true)).toBe(false);
    expect(sendCaption(room, "after close interim", false)).toBe(false);
    expect(room.send).toHaveBeenCalledTimes(1);
    expect(pendingCaptionCounts().pending).toBe(0);
  });
});
