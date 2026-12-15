import { describe, expect, it, vi } from "vitest";
import { CallEndAttemptRegistry } from "./endAttempt.js";
import type { CallEndConfirm } from "@office/shared";

/**
 * Participant confirmation attempts (V2-3B.3 completion): only a
 * snapshotted connection matching zone + session + attempt counts;
 * unresolved is sticky; silence/departure/stale replies never read
 * as ready.
 */

const ZONE = "acme_room";
const SESSION = "live:session-1";

function confirm(
  attemptId: string,
  overrides: Partial<CallEndConfirm> = {},
): CallEndConfirm {
  return {
    zoneId: ZONE,
    sessionId: SESSION,
    attemptId,
    status: "ready",
    pendingCount: 0,
    ...overrides,
  };
}

function setup(snapshot: Record<string, string>, waitMs = 40) {
  const registry = new CallEndAttemptRegistry();
  const sendRequest = vi.fn();
  const handle = registry.begin({
    zoneId: ZONE,
    sessionId: SESSION,
    snapshot: new Map(Object.entries(snapshot)),
    waitMs,
    sendRequest,
  });
  return { registry, sendRequest, handle };
}

describe("CallEndAttemptRegistry", () => {
  it("sends one scoped request per snapshot connection and resolves all-ready", async () => {
    const { registry, sendRequest, handle } = setup({ c1: "u1", c2: "u2" });
    expect(handle).not.toBeNull();
    expect(sendRequest).toHaveBeenCalledTimes(2);
    expect(sendRequest).toHaveBeenCalledWith("c1", {
      zoneId: ZONE,
      sessionId: SESSION,
      attemptId: handle!.attemptId,
    });

    expect(registry.confirm("c1", confirm(handle!.attemptId))).toBe(true);
    expect(registry.confirm("c2", confirm(handle!.attemptId))).toBe(true);
    await expect(handle!.outcome).resolves.toEqual({
      ready: 2,
      unresolved: 0,
      missing: 0,
      unresolvedPending: 0,
      responded: true,
    });
  });

  it("concurrent begins join the same attempt (one request round)", async () => {
    const { registry, sendRequest, handle } = setup({ c1: "u1" });
    const joined = registry.begin({
      zoneId: ZONE,
      sessionId: SESSION,
      snapshot: new Map([["c9", "u9"]]),
      waitMs: 40,
      sendRequest,
    });
    expect(joined!.attemptId).toBe(handle!.attemptId);
    expect(sendRequest).toHaveBeenCalledTimes(1);
    registry.confirm("c1", confirm(handle!.attemptId));
    await expect(joined!.outcome).resolves.toMatchObject({ ready: 1, missing: 0 });
  });

  it("unresolved is sticky and a positive pendingCount can never read as ready", async () => {
    const { registry, handle } = setup({ c1: "u1", c2: "u2" });
    const id = handle!.attemptId;
    registry.confirm("c1", confirm(id, { status: "unresolved", pendingCount: 2 }));
    registry.confirm("c1", confirm(id, { status: "ready", pendingCount: 0 }));
    // c2 claims ready but admits 1 pending final: unresolved wins.
    registry.confirm("c2", confirm(id, { status: "ready", pendingCount: 1 }));
    await expect(handle!.outcome).resolves.toEqual({
      ready: 0,
      unresolved: 2,
      missing: 0,
      unresolvedPending: 3,
      responded: true,
    });
  });

  it("rejects stale attempt, wrong session/zone and non-snapshot connections", async () => {
    const { registry, handle } = setup({ c1: "u1" }, 30);
    const id = handle!.attemptId;
    expect(registry.confirm("c1", confirm("attempt-stale"))).toBe(false);
    expect(registry.confirm("c1", confirm(id, { sessionId: "live:other" }))).toBe(false);
    expect(registry.confirm("c1", confirm(id, { zoneId: "project_room" }))).toBe(false);
    expect(registry.confirm("cX", confirm(id))).toBe(false);
    // Nothing valid arrived: at the bound it resolves missing, never ready.
    await expect(handle!.outcome).resolves.toEqual({
      ready: 0,
      unresolved: 0,
      missing: 1,
      unresolvedPending: 0,
      responded: false,
    });
  });

  it("partial response at the bound leaves the rest missing (departure never substitutes)", async () => {
    const { registry, handle } = setup({ c1: "u1", c2: "u2" }, 30);
    registry.confirm("c1", confirm(handle!.attemptId));
    await expect(handle!.outcome).resolves.toEqual({
      ready: 1,
      unresolved: 0,
      missing: 1,
      unresolvedPending: 0,
      responded: true,
    });
  });

  it("empty snapshot starts no attempt; a retry after settle starts a fresh one", async () => {
    const registry = new CallEndAttemptRegistry();
    expect(
      registry.begin({
        zoneId: ZONE,
        sessionId: SESSION,
        snapshot: new Map(),
        waitMs: 10,
        sendRequest: vi.fn(),
      }),
    ).toBeNull();

    const first = registry.begin({
      zoneId: ZONE,
      sessionId: SESSION,
      snapshot: new Map([["c1", "u1"]]),
      waitMs: 40,
      sendRequest: vi.fn(),
    })!;
    registry.confirm("c1", confirm(first.attemptId));
    await first.outcome;
    const second = registry.begin({
      zoneId: ZONE,
      sessionId: SESSION,
      snapshot: new Map([["c1", "u1"]]),
      waitMs: 40,
      sendRequest: vi.fn(),
    })!;
    expect(second.attemptId).not.toBe(first.attemptId);
    registry.confirm("c1", confirm(second.attemptId));
    await expect(second.outcome).resolves.toMatchObject({ ready: 1 });
  });
});
