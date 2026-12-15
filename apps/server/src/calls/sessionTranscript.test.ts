import { describe, expect, it } from "vitest";
import {
  SESSION_TRANSCRIPT_MAX_CHARS,
  SESSION_TRANSCRIPT_MAX_SEGMENTS,
  SessionTranscriptStore,
  type SessionScope,
} from "./sessionTranscript.js";

const SCOPE: SessionScope = { workspaceId: "ws-1", zoneId: "acme_room", sessionId: "live:aaa" };
const MAYA = { userId: "dev-maya", name: "Maya" };
const ARJUN = { userId: "dev-arjun", name: "Arjun" };

describe("SessionTranscriptStore", () => {
  it("stays ordered across a speaker's socket change, retaining user id, name and server time", () => {
    const store = new SessionTranscriptStore();
    store.begin(SCOPE);
    // Maya speaks, disconnects/rejoins (new socket) and speaks again; the
    // server-side transcript keeps both words under her authenticated id.
    expect(
      store.append(SCOPE, { ...MAYA, text: "the deadline moves to 22 Nov", clientTs: 100 }, 1_000),
    ).toBe("appended");
    expect(
      store.append(SCOPE, { ...ARJUN, text: "confirmed", clientTs: 90 }, 1_010),
    ).toBe("appended");
    expect(
      store.append(SCOPE, { ...MAYA, text: "and I will notify Acme today", clientTs: 500 }, 2_000),
    ).toBe("appended");

    const view = store.view(SCOPE)!;
    // Server receipt order wins over client timestamps (Arjun's ts is
    // lower but his line arrived second).
    expect(view.transcript).toBe(
      "Maya: the deadline moves to 22 Nov\nArjun: confirmed\nMaya: and I will notify Acme today",
    );
    expect(view.incomplete).toBe(false);
    expect(view.segments.map((s) => [s.userId, s.serverSeq, s.serverTs])).toEqual([
      ["dev-maya", 1, 1_000],
      ["dev-arjun", 2, 1_010],
      ["dev-maya", 3, 2_000],
    ]);
    // Client ts is retained verbatim but never reorders.
    expect(view.segments.map((s) => s.clientTs)).toEqual([100, 90, 500]);
  });

  it("preserves genuine repeated utterances as separate segments", () => {
    const store = new SessionTranscriptStore();
    store.begin(SCOPE);
    for (let i = 0; i < 3; i += 1) {
      expect(
        store.append(SCOPE, { ...MAYA, text: "yes", clientTs: 42 }, 1_000 + i),
      ).toBe("appended");
    }
    const view = store.view(SCOPE)!;
    expect(view.segmentCount).toBe(3);
    expect(view.transcript).toBe("Maya: yes\nMaya: yes\nMaya: yes");
    expect(view.segments.map((s) => s.serverSeq)).toEqual([1, 2, 3]);
  });

  it("keeps more than the legacy 500 lines without dropping any when within bounds", () => {
    const store = new SessionTranscriptStore();
    store.begin(SCOPE);
    for (let i = 0; i < 501; i += 1) {
      expect(store.append(SCOPE, { ...MAYA, text: `line ${i}`, clientTs: i }, i)).toBe("appended");
    }
    const view = store.view(SCOPE)!;
    expect(view.segmentCount).toBe(501);
    expect(view.transcript.split("\n")[0]).toBe("Maya: line 0");
    expect(view.incomplete).toBe(false);
  });

  it("marks the session incomplete at the segment bound instead of silently dropping the oldest", () => {
    const store = new SessionTranscriptStore({ maxSegments: 3, maxChars: 1_000_000 });
    store.begin(SCOPE);
    for (let i = 0; i < 3; i += 1) {
      store.append(SCOPE, { ...MAYA, text: `line ${i}`, clientTs: i }, i);
    }
    expect(store.append(SCOPE, { ...MAYA, text: "line 3", clientTs: 3 }, 3)).toBe("overflow");
    expect(store.append(SCOPE, { ...ARJUN, text: "line 4", clientTs: 4 }, 4)).toBe("overflow");
    const view = store.view(SCOPE)!;
    // Kept lines are intact and still readable for recovery accounting;
    // nothing was evicted and the overflow is explicit, never silent.
    expect(view.transcript).toBe("Maya: line 0\nMaya: line 1\nMaya: line 2");
    expect(view.incomplete).toBe(true);
    expect(view.overflowCount).toBe(2);
  });

  it("marks the session incomplete at the char bound without storing a partial line", () => {
    const store = new SessionTranscriptStore({ maxSegments: 100, maxChars: 20 });
    store.begin(SCOPE);
    expect(store.append(SCOPE, { ...MAYA, text: "one", clientTs: 1 }, 1)).toBe("appended");
    // "Maya: one" is 9 chars; this 17-char line plus separator exceeds 20.
    expect(store.append(SCOPE, { ...ARJUN, text: "a very long line", clientTs: 2 }, 2)).toBe(
      "overflow",
    );
    expect(store.view(SCOPE)?.transcript).toBe("Maya: one");
    expect(store.view(SCOPE)?.incomplete).toBe(true);
  });

  it("once incomplete, counts further finals without appending a shorter line that would fit", () => {
    const store = new SessionTranscriptStore({ maxSegments: 100, maxChars: 20 });
    store.begin(SCOPE);
    expect(store.append(SCOPE, { ...MAYA, text: "one", clientTs: 1 }, 1)).toBe("appended");
    expect(store.append(SCOPE, { ...ARJUN, text: "a very long line", clientTs: 2 }, 2)).toBe(
      "overflow",
    );
    // "Maya: x" plus separator would fit in 20 chars, but the kept
    // transcript must stay a true prefix: refused and counted.
    expect(store.append(SCOPE, { ...MAYA, text: "x", clientTs: 3 }, 3)).toBe("overflow");
    const view = store.view(SCOPE)!;
    expect(view.transcript).toBe("Maya: one");
    expect(view.segmentCount).toBe(1);
    expect(view.overflowCount).toBe(2);
    expect(view.incomplete).toBe(true);

    // A first line too long alone also poisons the prefix for later shorts.
    const fresh = new SessionTranscriptStore({ maxSegments: 100, maxChars: 10 });
    fresh.begin(SCOPE);
    expect(fresh.append(SCOPE, { ...MAYA, text: "longer than ten", clientTs: 1 }, 1)).toBe(
      "overflow",
    );
    expect(fresh.append(SCOPE, { ...MAYA, text: "x", clientTs: 2 }, 2)).toBe("overflow");
    expect(fresh.view(SCOPE)?.transcript).toBe("");
    expect(fresh.view(SCOPE)?.overflowCount).toBe(2);
  });

  it("bounds a default store by both constants", () => {
    expect(SESSION_TRANSCRIPT_MAX_SEGMENTS).toBeGreaterThan(500);
    expect(SESSION_TRANSCRIPT_MAX_CHARS).toBeGreaterThan(0);
    const store = new SessionTranscriptStore();
    store.begin(SCOPE);
    for (let i = 0; i < SESSION_TRANSCRIPT_MAX_SEGMENTS + 1; i += 1) {
      store.append(SCOPE, { ...MAYA, text: "x", clientTs: i }, i);
    }
    const view = store.view(SCOPE)!;
    expect(view.segmentCount).toBe(SESSION_TRANSCRIPT_MAX_SEGMENTS);
    expect(view.incomplete).toBe(true);
  });

  it("freezes a drained session: later appends cannot mutate its kept segments", () => {
    const store = new SessionTranscriptStore();
    store.begin(SCOPE);
    store.append(SCOPE, { ...MAYA, text: "closing words", clientTs: 1 }, 1);
    store.freeze(SCOPE);
    expect(store.append(SCOPE, { ...MAYA, text: "late words", clientTs: 2 }, 2)).toBe("frozen");
    const view = store.view(SCOPE)!;
    expect(view.transcript).toBe("Maya: closing words");
    // A frozen refusal is fencing, not size overflow.
    expect(view.incomplete).toBe(false);
    expect(view.overflowCount).toBe(0);
  });

  it("isolates scopes by workspace, zone and session, and releases on demand", () => {
    const store = new SessionTranscriptStore();
    const otherZone: SessionScope = { ...SCOPE, zoneId: "meeting_a" };
    const otherSession: SessionScope = { ...SCOPE, sessionId: "live:bbb" };
    const otherWorkspace: SessionScope = { ...SCOPE, workspaceId: "ws-2" };
    for (const scope of [SCOPE, otherZone, otherSession, otherWorkspace]) store.begin(scope);
    store.append(SCOPE, { ...MAYA, text: "acme words", clientTs: 1 }, 1);
    store.append(otherZone, { ...MAYA, text: "meeting a words", clientTs: 1 }, 1);
    expect(store.view(SCOPE)?.transcript).toBe("Maya: acme words");
    expect(store.view(otherZone)?.transcript).toBe("Maya: meeting a words");
    // Appending to an unbegun scope is refused, never auto-attached.
    expect(
      store.append({ ...SCOPE, sessionId: "live:never-begun" }, { ...MAYA, text: "x", clientTs: 1 }, 1),
    ).toBe("unknown");
    store.release(SCOPE);
    expect(store.view(SCOPE)).toBeUndefined();
    expect(store.view(otherZone)?.transcript).toBe("Maya: meeting a words");
    expect(store.size).toBe(3);
    store.releaseAll();
    expect(store.size).toBe(0);
  });

  it("deduplicates a scoped retry and rejects conflicting identity reuse (V2-3B.2)", () => {
    const store = new SessionTranscriptStore();
    store.begin(SCOPE);
    const base = {
      ...MAYA,
      text: "deadline moves",
      clientTs: 10,
      segmentId: "seg-1",
      trackId: "track-maya",
      clientSeq: 1,
      startMs: 100,
      endMs: 900,
    };
    const first = store.appendScoped(SCOPE, base, 1_000);
    expect(first.result).toBe("appended");
    expect(first.segment?.serverSeq).toBe(1);
    expect(first.segment?.startMs).toBe(100);
    // Exact retry (same identity + content): duplicate, no second row.
    const retry = store.appendScoped(SCOPE, { ...base }, 1_050);
    expect(retry.result).toBe("duplicate");
    expect(retry.segment?.serverSeq).toBe(1);
    expect(store.view(SCOPE)?.segmentCount).toBe(1);
    // Same segment id, different words: conflict, nothing stored.
    expect(store.appendScoped(SCOPE, { ...base, text: "different words" }, 1_060).result).toBe(
      "conflict",
    );
    // Same (track, clientSeq), different segment id: conflict.
    expect(
      store.appendScoped(SCOPE, { ...base, segmentId: "seg-2", text: "other" }, 1_070).result,
    ).toBe("conflict");
    // Same words, new segment id + next seq: a genuine repeat, stored.
    const repeat = store.appendScoped(
      SCOPE,
      { ...base, segmentId: "seg-2", clientSeq: 2, clientTs: 11 },
      1_080,
    );
    expect(repeat.result).toBe("appended");
    expect(repeat.segment?.serverSeq).toBe(2);
    // Another user's segment reusing Maya's track: conflict.
    expect(
      store.appendScoped(
        SCOPE,
        { ...ARJUN, text: "hijack", clientTs: 12, segmentId: "seg-3", trackId: "track-maya", clientSeq: 3 },
        1_090,
      ).result,
    ).toBe("conflict");
    expect(store.view(SCOPE)?.transcript).toBe("Maya: deadline moves\nMaya: deadline moves");
    expect(store.view(SCOPE)?.participantUserIds).toEqual(["dev-maya"]);
  });

  it("flags per-track sequence gaps without fabricating segments, and clears when filled", () => {
    const store = new SessionTranscriptStore();
    store.begin(SCOPE);
    const seg = (id: string, seq: number, text: string) =>
      store.appendScoped(
        SCOPE,
        { ...MAYA, text, clientTs: seq, segmentId: id, trackId: "track-maya", clientSeq: seq },
        1_000 + seq,
      );
    expect(seg("seg-1", 1, "one").result).toBe("appended");
    expect(seg("seg-3", 3, "three").result).toBe("appended");
    const gapped = store.view(SCOPE)!;
    expect(gapped.gapCount).toBe(1);
    expect(gapped.incomplete).toBe(true);
    expect(gapped.segmentCount).toBe(2);
    // The missing segment arrives late (retry): stored, gap clears.
    expect(seg("seg-2", 2, "two").result).toBe("appended");
    const filled = store.view(SCOPE)!;
    expect(filled.gapCount).toBe(0);
    expect(filled.incomplete).toBe(false);
    // Server order is receipt order, not clientSeq order.
    expect(filled.segments.map((s) => s.clientSeq)).toEqual([1, 3, 2]);
  });

  it("binds participants/tracks explicitly and refuses a track owned by another user", () => {
    const store = new SessionTranscriptStore();
    store.begin(SCOPE);
    expect(store.bindParticipant(SCOPE, { userId: "dev-maya", name: "Maya", trackId: "t1" }).ok).toBe(true);
    expect(store.bindParticipant(SCOPE, { userId: "dev-arjun", name: "Arjun", trackId: "t1" })).toEqual({
      ok: false,
      reason: "track_conflict",
    });
    expect(store.isParticipant(SCOPE, "dev-maya")).toBe(true);
    expect(store.isParticipant(SCOPE, "dev-arjun")).toBe(false);
    expect(store.bindParticipant({ ...SCOPE, sessionId: "live:unknown" }, { userId: "dev-maya", name: "Maya" })).toEqual({
      ok: false,
      reason: "unknown",
    });
  });

  it("returns copies: mutating a view cannot rewrite kept segments", () => {
    const store = new SessionTranscriptStore();
    store.begin(SCOPE);
    store.append(SCOPE, { ...MAYA, text: "original", clientTs: 1 }, 7);
    const view = store.view(SCOPE)!;
    (view.segments[0] as { text: string }).text = "tampered";
    expect(store.view(SCOPE)?.segments[0]?.text).toBe("original");
    expect(store.view(SCOPE)?.transcript).toBe("Maya: original");
  });
});
