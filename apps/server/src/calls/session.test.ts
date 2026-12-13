import { describe, expect, it, vi } from "vitest";
import {
  CallSessionRegistry,
  LIVE_DRAIN_MAX_PER_ZONE,
  LIVE_DRAIN_TTL_MS,
  isCallSessionZone,
  roomCallSessions,
} from "./session.js";

describe("CallSessionRegistry", () => {
  it("issues one active session per zone and keeps it until closed or rotated", () => {
    const registry = new CallSessionRegistry(vi.fn());
    const first = registry.ensure("acme_room");
    expect(registry.ensure("acme_room").id).toBe(first.id);
    expect(registry.current("acme_room")?.state).toBe("active");
    expect(registry.lookup("acme_room", first.id)?.id).toBe(first.id);
    expect(registry.lookup("acme_room", "nope")).toBeUndefined();
    // Scoped per zone: another room in the same office differs.
    expect(registry.ensure("meeting_a").id).not.toBe(first.id);
  });

  it("close consumes the active session, clears the buffer once, and the next ensure mints fresh", () => {
    const clearZone = vi.fn();
    const registry = new CallSessionRegistry(clearZone);
    const first = registry.ensure("acme_room");
    clearZone.mockClear();
    expect(registry.close("acme_room", "other-id")).toBe(false);
    expect(clearZone).not.toHaveBeenCalled();
    expect(registry.close("acme_room", first.id)).toBe(true);
    expect(clearZone).toHaveBeenCalledTimes(1);
    expect(registry.current("acme_room")).toBeUndefined();
    // Idempotent: a racing loser cannot clear again or close a successor.
    expect(registry.close("acme_room", first.id)).toBe(false);
    expect(clearZone).toHaveBeenCalledTimes(1);
    const next = registry.ensure("acme_room");
    expect(next.id).not.toBe(first.id);
    clearZone.mockClear();
    expect(registry.close("acme_room", first.id)).toBe(false);
    expect(clearZone).not.toHaveBeenCalled();
    expect(registry.current("acme_room")?.id).toBe(next.id);
  });

  it("rotate captures an immutable snapshot that survives the next mint until it saves", () => {
    const clearZone = vi.fn();
    let buffered = "Maya: one\nArjun: two";
    const registry = new CallSessionRegistry(clearZone, () => buffered);
    const first = registry.ensure("project_room");
    registry.rotate("project_room");
    // The snapshot is the finals as of rotation, whatever happens next.
    buffered = "Maya: unrelated later finals";
    expect(registry.lookupWithTranscript("project_room", first.id)).toEqual({
      session: { id: first.id, zoneId: "project_room", state: "closed" },
      transcript: "Maya: one\nArjun: two",
    });
    // Room reuse mints a successor without discarding the snapshot.
    const next = registry.ensure("project_room");
    expect(next.id).not.toBe(first.id);
    expect(registry.lookupWithTranscript("project_room", first.id)?.transcript).toBe(
      "Maya: one\nArjun: two",
    );
    expect(registry.lookupWithTranscript("project_room", next.id)?.transcript).toBe(
      "Maya: unrelated later finals",
    );
    expect(registry.lookupWithTranscript("project_room", "other")).toBeUndefined();
    // Saving from the drained snapshot consumes it exactly once.
    expect(registry.close("project_room", first.id)).toBe(true);
    expect(registry.lookupWithTranscript("project_room", first.id)).toBeUndefined();
    expect(registry.close("project_room", first.id)).toBe(false);
    expect(registry.current("project_room")?.id).toBe(next.id);
  });

  it("drained snapshots expire by TTL and are bounded per zone", () => {
    let now = 1_000_000;
    const registry = new CallSessionRegistry(
      vi.fn(),
      () => "buffered",
      () => now,
    );
    const ids: string[] = [];
    for (let i = 0; i < LIVE_DRAIN_MAX_PER_ZONE + 2; i += 1) {
      const session = registry.ensure("acme_room");
      ids.push(session.id);
      registry.rotate("acme_room");
    }
    // Only the newest bounded snapshots survive.
    expect(registry.lookup("acme_room", ids[0])).toBeUndefined();
    expect(registry.lookup("acme_room", ids[ids.length - 1])?.id).toBe(ids[ids.length - 1]);
    // Past the TTL everything drained is gone.
    now += LIVE_DRAIN_TTL_MS + 1;
    expect(registry.lookup("acme_room", ids[ids.length - 1])).toBeUndefined();
    expect(registry.current("acme_room")).toBeUndefined();
  });

  it("activeSession reports only the active session (the caption fence)", () => {
    const registry = new CallSessionRegistry(vi.fn());
    const session = registry.ensure("acme_room");
    expect(registry.activeSession("acme_room")?.id).toBe(session.id);
    registry.rotate("acme_room");
    expect(registry.activeSession("acme_room")).toBeUndefined();
    registry.ensure("acme_room");
    expect(registry.activeSession("acme_room")?.id).not.toBe(session.id);
  });
});

describe("isCallSessionZone", () => {
  it("covers only zones that can hold a call", () => {
    expect(isCallSessionZone("acme_room")).toBe(true);
    expect(isCallSessionZone("project_room")).toBe(true);
    expect(isCallSessionZone("meeting_a")).toBe(true);
    expect(isCallSessionZone("library")).toBe(false);
    expect(isCallSessionZone("cafe")).toBe(false);
    expect(isCallSessionZone("no_such_zone")).toBe(false);
    expect(isCallSessionZone("")).toBe(false);
  });
});

describe("roomCallSessions", () => {
  it("accepts a capable room and rejects stubs without the session surface", () => {
    const room = {
      sessionIdForZone: () => "s",
      callSession: () => undefined,
      callTranscript: () => "",
      callSessionForKey: () => undefined,
      closeCallSession: () => false,
    };
    expect(roomCallSessions(room)).toBe(room);
    expect(roomCallSessions({ state: { players: new Map() } })).toBeNull();
    expect(roomCallSessions(null)).toBeNull();
    expect(roomCallSessions(undefined)).toBeNull();
  });
});
