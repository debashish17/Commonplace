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
