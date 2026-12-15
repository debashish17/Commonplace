import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CAPTIONS_MAX,
  FINALS_MAX,
  FINALS_MAX_CHARS,
  bindCaptionRoom,
  captionStats,
  clearCaptionSession,
  finalSegments,
  handleCallSessionMessage,
  knownCaptionSessionId,
  subscribeCallSession,
  useCaptions,
} from "./store.js";
import { resetCaptionSenderForTests, sendCaption, setCaptionSessionContext } from "./sender.js";
import { preserveRecovery, useRecoveries } from "../recovery.js";

function feed(room: { handlers: Map<string, (message: unknown) => void> }, message: unknown): void {
  room.handlers.get("caption")?.(message);
}

describe("caption store", () => {
  beforeEach(() => {
    useCaptions.getState().clearCaptions();
  });

  it("collects broadcasts and keeps final-only segments for end of meeting", () => {
    const room = { handlers: new Map<string, (message: unknown) => void>() };
    bindCaptionRoom({ onMessage: (type, cb) => void room.handlers.set(type, cb) });

    feed(room, { name: "Maya", text: "moving go-", final: false, ts: 1 });
    feed(room, { name: "Maya", text: "moving go-live", final: true, ts: 2 });
    feed(room, { name: "Arjun", text: "i will take it", final: true, ts: 3 });

    const state = useCaptions.getState();
    expect(state.captions).toHaveLength(3);
    expect(state.captions[0]).toMatchObject({ name: "Maya", final: false });
    expect(finalSegments()).toEqual([
      { name: "Maya", text: "moving go-live", ts: 2 },
      { name: "Arjun", text: "i will take it", ts: 3 },
    ]);
  });

  it("drops malformed broadcasts without touching the store", () => {
    const room = { handlers: new Map<string, (message: unknown) => void>() };
    bindCaptionRoom({ onMessage: (type, cb) => void room.handlers.set(type, cb) });

    feed(room, { name: "", text: "no speaker", final: true, ts: 1 });
    feed(room, { text: "no name at all", final: true, ts: 2 });
    feed(room, "not an object");

    expect(useCaptions.getState().captions).toEqual([]);
    expect(finalSegments()).toEqual([]);
  });

  it("caps the live list at the newest captions", () => {
    const room = { handlers: new Map<string, (message: unknown) => void>() };
    bindCaptionRoom({ onMessage: (type, cb) => void room.handlers.set(type, cb) });

    for (let i = 0; i < CAPTIONS_MAX + 10; i += 1) {
      feed(room, { name: "Maya", text: `line ${i}`, final: false, ts: i });
    }
    const captions = useCaptions.getState().captions;
    expect(captions).toHaveLength(CAPTIONS_MAX);
    expect(captions[0].text).toBe("line 10");
    expect(captions[captions.length - 1].text).toBe(`line ${CAPTIONS_MAX + 9}`);
  });

  it("clearing captions never touches parked recoveries", () => {
    // Recoveries live in their own store now (Phase 4A.3 room recovery):
    // ordinary caption cleanup for a later call must not drop them.
    useRecoveries.getState().resetRecoveries();
    preserveRecovery(
      { workspaceId: "northwind-demo", userId: null, zoneId: "acme_room", sessionId: "live:s-1" },
      "Maya: go-live moves\nArjun: confirmed",
    );
    expect(useRecoveries.getState().recoveries).toHaveLength(1);

    useCaptions.getState().pushCaption({ name: "Maya", text: "later words", final: true, ts: 5 });
    useCaptions.getState().clearCaptions();
    expect(useCaptions.getState().captions).toEqual([]);
    expect(useRecoveries.getState().recoveries).toHaveLength(1);
    expect(useRecoveries.getState().recoveries[0].text).toBe("Maya: go-live moves\nArjun: confirmed");
    useRecoveries.getState().resetRecoveries();
  });

  it("counts received captions monotonically per speaker, surviving clears and list eviction", () => {
    // Regression trace counters (V2-3B.1 second-speaker): delivery and mute
    // exclusion are proven by counter deltas, never by slicing the capped
    // live list. Counters are lifetime-monotonic: clearCaptions empties the
    // lists but must not rewind them.
    const base = captionStats();
    const state = useCaptions.getState();
    state.pushCaption({ name: "Maya", text: "moving", final: false, ts: 1 });
    state.pushCaption({ name: "Maya", text: "moving go-live", final: true, ts: 2 });
    state.pushCaption({ name: "Arjun", text: "confirmed", final: true, ts: 3 });

    const after = captionStats();
    expect(after.receivedInterim - base.receivedInterim).toBe(1);
    expect(after.receivedFinal - base.receivedFinal).toBe(2);
    expect(after.bySpeaker.Maya).toEqual({
      interim: (base.bySpeaker.Maya?.interim ?? 0) + 1,
      final: (base.bySpeaker.Maya?.final ?? 0) + 1,
    });
    expect(after.bySpeaker.Arjun).toEqual({
      interim: base.bySpeaker.Arjun?.interim ?? 0,
      final: (base.bySpeaker.Arjun?.final ?? 0) + 1,
    });

    useCaptions.getState().clearCaptions();
    expect(useCaptions.getState().captions).toEqual([]);
    useCaptions.getState().pushCaption({ name: "Arjun", text: "again", final: true, ts: 4 });
    const later = captionStats();
    expect(later.receivedFinal - after.receivedFinal).toBe(1);
    expect(later.bySpeaker.Arjun.final - after.bySpeaker.Arjun.final).toBe(1);
  });

  it("keeps the start of a long meeting past the old 500-final drop point", () => {
    const room = { handlers: new Map<string, (message: unknown) => void>() };
    bindCaptionRoom({ onMessage: (type, cb) => void room.handlers.set(type, cb) });

    for (let i = 0; i < 520; i += 1) {
      feed(room, { name: i % 2 === 0 ? "Maya" : "Arjun", text: `line ${i}`, final: true, ts: i });
    }

    const finals = finalSegments();
    expect(finals).toHaveLength(520);
    expect(finals[0]).toEqual({ name: "Maya", text: "line 0", ts: 0 });
    expect(finals[519]).toEqual({ name: "Arjun", text: "line 519", ts: 519 });
    expect(useCaptions.getState().finalsOmitted).toBe(0);
    // The short scrolling view stays independent: newest 50 only.
    const captions = useCaptions.getState().captions;
    expect(captions).toHaveLength(CAPTIONS_MAX);
    expect(captions[0].text).toBe("line 470");
    expect(captions[captions.length - 1].text).toBe("line 519");
  });

  it("deduplicates scoped finals by segment id but keeps genuine repeats (V2-3B.2)", () => {
    useCaptions.getState().clearCaptions();
    const state = useCaptions.getState();
    const scoped = { userId: "dev-maya", sessionId: "live:s1", trackId: "track-a" };
    state.pushCaption({ name: "Maya", text: "same words", final: true, ts: 1, ...scoped, segmentId: "seg-1", clientSeq: 1 });
    // Retry broadcast of the same segment: live list grows, record does not.
    state.pushCaption({ name: "Maya", text: "same words", final: true, ts: 2, ...scoped, segmentId: "seg-1", clientSeq: 1 });
    // Genuine repeat (new segment): stored as its own line.
    state.pushCaption({ name: "Maya", text: "same words", final: true, ts: 3, ...scoped, segmentId: "seg-2", clientSeq: 2 });

    expect(finalSegments()).toHaveLength(2);
    expect(finalSegments().map((f) => f.segmentId)).toEqual(["seg-1", "seg-2"]);
    expect(useCaptions.getState().captions).toHaveLength(3);
  });

  it("preserves the bounded prefix at the segment bound and counts omitted finals", () => {
    const state = useCaptions.getState();
    for (let i = 0; i < FINALS_MAX + 1; i += 1) {
      state.pushCaption({ name: "Maya", text: `line ${i}`, final: true, ts: i });
    }
    expect(FINALS_MAX).toBe(1000);
    expect(finalSegments()).toHaveLength(FINALS_MAX);
    expect(finalSegments()[0].text).toBe("line 0");
    expect(finalSegments()[FINALS_MAX - 1].text).toBe(`line ${FINALS_MAX - 1}`);
    expect(useCaptions.getState().finalsOmitted).toBe(1);

    // Later finals are refused whole: the prefix never changes and the count grows.
    state.pushCaption({ name: "Arjun", text: "one too many", final: true, ts: 9999 });
    expect(finalSegments()).toHaveLength(FINALS_MAX);
    expect(finalSegments()[FINALS_MAX - 1].text).toBe(`line ${FINALS_MAX - 1}`);
    expect(useCaptions.getState().finalsOmitted).toBe(2);
  });

  it("preserves the bounded prefix at the assembled-character bound without partial lines", () => {
    const state = useCaptions.getState();
    for (let i = 0; i < 120; i += 1) {
      state.pushCaption({ name: "Maya", text: `line ${i} ${"x".repeat(1000)}`, final: true, ts: i });
    }
    const finals = finalSegments();
    const assembled = finals.map((s) => `${s.name}: ${s.text}`).join("\n");
    expect(assembled.length).toBeLessThanOrEqual(FINALS_MAX_CHARS);
    expect(FINALS_MAX_CHARS).toBe(100_000);
    expect(useCaptions.getState().finalsOmitted).toBeGreaterThan(0);
    expect(finals[0].text).toContain("line 0 ");
    for (const segment of finals) {
      expect(segment.text.match(/x/g)).toHaveLength(1000);
    }
  });

  it("once omitted, counts further finals without appending a shorter line until reset", () => {
    const state = useCaptions.getState();
    // One line too long on its own: the prefix is empty and already omitted.
    state.pushCaption({ name: "M", text: "x".repeat(FINALS_MAX_CHARS), final: true, ts: 1 });
    expect(finalSegments()).toEqual([]);
    expect(useCaptions.getState().finalsOmitted).toBe(1);
    // A short later line would fit the character bound, but the kept copy
    // must stay a true prefix: it is counted, not appended.
    state.pushCaption({ name: "Maya", text: "short", final: true, ts: 2 });
    expect(finalSegments()).toEqual([]);
    expect(useCaptions.getState().finalsOmitted).toBe(2);
    // Reset (a new call) allows appending again.
    state.clearCaptions();
    state.pushCaption({ name: "Maya", text: "short", final: true, ts: 3 });
    expect(finalSegments()).toEqual([{ name: "Maya", text: "short", ts: 3 }]);
    expect(useCaptions.getState().finalsOmitted).toBe(0);
  });

  it("bounds multibyte finals by assembled characters (the server unit), keeping whole lines", () => {
    const state = useCaptions.getState();
    state.pushCaption({ name: "M", text: "é".repeat(99_996), final: true, ts: 1 });
    state.pushCaption({ name: "M", text: "é", final: true, ts: 2 });
    const finals = finalSegments();
    expect(finals).toHaveLength(1);
    expect(finals[0].text).toHaveLength(99_996);
    expect(useCaptions.getState().finalsOmitted).toBe(1);
  });

  it("resets the finals bounds when captions clear", () => {
    const state = useCaptions.getState();
    for (let i = 0; i < FINALS_MAX + 1; i += 1) {
      state.pushCaption({ name: "Maya", text: `line ${i}`, final: true, ts: i });
    }
    expect(useCaptions.getState().finalsOmitted).toBe(1);
    state.clearCaptions();
    expect(useCaptions.getState().finalsOmitted).toBe(0);
    expect(finalSegments()).toEqual([]);
    state.pushCaption({ name: "Arjun", text: "fresh start", final: true, ts: 2000 });
    expect(finalSegments()).toEqual([{ name: "Arjun", text: "fresh start", ts: 2000 }]);
    expect(useCaptions.getState().finalsOmitted).toBe(0);
  });

  it("clears everything on demand", () => {
    useCaptions.getState().pushCaption({ name: "Maya", text: "hi", final: true, ts: 1 });
    useCaptions.getState().clearCaptions();
    expect(useCaptions.getState().captions).toEqual([]);
    expect(finalSegments()).toEqual([]);
  });
});

describe("scoped session guard at the room binding (lead review)", () => {
  beforeEach(() => {
    useCaptions.getState().clearCaptions();
    clearCaptionSession();
    resetCaptionSenderForTests();
  });
  afterEach(() => {
    clearCaptionSession();
    resetCaptionSenderForTests();
    useCaptions.getState().clearCaptions();
  });

  function boundRoom() {
    const room = { handlers: new Map<string, (message: unknown) => void>() };
    bindCaptionRoom({ onMessage: (type, cb) => void room.handlers.set(type, cb) });
    return room;
  }
  const scopedCaption = (sessionId: string, text: string, segmentId = "seg-1") => ({
    name: "Maya", text, final: true, ts: 1,
    userId: "dev-maya", sessionId, segmentId, trackId: "track-a", clientSeq: 1,
  });

  it("accepts only captions naming the current session; legacy still flows", () => {
    const room = boundRoom();
    // No session known yet: scoped captions fail closed.
    feed(room, scopedCaption("live:a", "too early"));
    expect(finalSegments()).toEqual([]);

    expect(handleCallSessionMessage({ zoneId: "acme_room", sessionId: "live:a", state: "active" }))
      .not.toBeNull();
    feed(room, scopedCaption("live:a", "current words"));
    feed(room, scopedCaption("live:old", "stale words", "seg-old"));
    feed(room, { name: "Arjun", text: "legacy words", final: true, ts: 3 });
    expect(finalSegments().map((f) => f.text)).toEqual(["current words", "legacy words"]);
  });

  it("ignores delayed announcements for foreign or already-closed sessions", () => {
    const room = boundRoom();
    const notified: string[] = [];
    const unsub = subscribeCallSession((m) => { notified.push(`${m.sessionId}:${m.state}`); });
    try {
      handleCallSessionMessage({ zoneId: "acme_room", sessionId: "live:a", state: "active" });
      // Delayed foreign events must not switch or fence the current call.
      expect(handleCallSessionMessage({ zoneId: "acme_room", sessionId: "live:other", state: "active" })).toBeNull();
      expect(handleCallSessionMessage({ zoneId: "acme_room", sessionId: "live:other", state: "closed" })).toBeNull();
      expect(knownCaptionSessionId()).toBe("live:a");
      feed(room, scopedCaption("live:a", "still current"));
      expect(finalSegments().map((f) => f.text)).toEqual(["still current"]);
      expect(notified).toEqual(["live:a:active"]);

      // Closing the current session clears knowledge and fences sends.
      handleCallSessionMessage({ zoneId: "acme_room", sessionId: "live:a", state: "closed" });
      expect(knownCaptionSessionId()).toBeNull();
      feed(room, scopedCaption("live:a", "after close", "seg-2"));
      expect(finalSegments().map((f) => f.text)).toEqual(["still current"]);
      // A delayed active for the closed session cannot resurrect it.
      expect(handleCallSessionMessage({ zoneId: "acme_room", sessionId: "live:a", state: "active" })).toBeNull();
    } finally {
      unsub();
    }
  });

  it("sender fence survives a delayed active announcement (no resurrection)", () => {
    setCaptionSessionContext({ sessionId: "live:a", trackId: "track-a" });
    handleCallSessionMessage({ zoneId: "acme_room", sessionId: "live:a", state: "closed" });
    const room = { send: vi.fn() };
    expect(sendCaption(room, "fenced", true)).toBe(false);
    expect(handleCallSessionMessage({ zoneId: "acme_room", sessionId: "live:a", state: "active" })).toBeNull();
    expect(sendCaption(room, "still fenced", true)).toBe(false);
    expect(room.send).not.toHaveBeenCalled();
  });

  it("dedupe keys on session+segment identity, not segment alone", () => {
    const state = useCaptions.getState();
    const base = { name: "Maya", text: "same words", final: true, ts: 1, trackId: "track-a", clientSeq: 1 };
    state.pushCaption({ ...base, sessionId: "live:a", segmentId: "seg-1" });
    state.pushCaption({ ...base, ts: 2, sessionId: "live:a", segmentId: "seg-1" }); // duplicate
    state.pushCaption({ ...base, ts: 3, sessionId: "live:b", segmentId: "seg-1" }); // other session
    expect(finalSegments()).toHaveLength(2);
    expect(finalSegments().map((f) => f.sessionId)).toEqual(["live:a", "live:b"]);
  });
});
