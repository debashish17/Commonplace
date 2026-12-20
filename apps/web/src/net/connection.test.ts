// @vitest-environment jsdom
//
// Phase 4 batch updates: one decoded room patch must publish one coalesced
// store change, however many players it touched. The fake SDK below records the
// callbacks `attach` registers per raw instance; a test then plays a patch the
// way the real decoder does (mutate the raw objects, fire the callbacks, then
// fire the room's state-change) and observes the net store.

import { DEFAULT_LOOK } from "@office/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSelfSnapshot, startNet, stopNet } from "./connection.js";
import type { RawNpcState, RawPlayerState } from "./interp.js";
import { useNet } from "./store.js";

interface FakeEntry {
  add: Array<(value: unknown, key: string) => void>;
  remove: Array<(value: unknown, key: string) => void>;
  change: Array<() => void>;
}

interface FakeRoom {
  sessionId: string;
  reconnectionToken: string;
  state: { players: Map<string, RawPlayerState>; npcs: Map<string, RawNpcState> };
  reconnection: { enabled: boolean };
  onMessage: () => void;
  send: () => void;
  onError: () => void;
  onDrop: (cb: () => void) => void;
  onLeave: (cb: () => void) => void;
  onStateChange: (cb: () => void) => void;
  leave: () => Promise<void>;
  stateChangeCbs: Array<() => void>;
  dropCb: (() => void) | null;
}

const fakeSdk = vi.hoisted(() => {
  const entries = new WeakMap<object, FakeEntry>();
  const entry = (instance: object): FakeEntry => {
    let found = entries.get(instance);
    if (!found) {
      found = { add: [], remove: [], change: [] };
      entries.set(instance, found);
    }
    return found;
  };

  const noop = () => undefined;
  const proxyFor = (instance: Record<string, unknown>): unknown =>
    new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "onAdd") {
            return (cb: (value: unknown, key: string) => void, immediate = true) => {
              entry(instance).add.push(cb);
              if (immediate && instance instanceof Map) {
                instance.forEach((value, key) => cb(value, key as string));
              }
              return noop;
            };
          }
          if (prop === "onRemove") {
            return (cb: (value: unknown, key: string) => void) => {
              entry(instance).remove.push(cb);
              return noop;
            };
          }
          if (prop === "onChange") {
            return (cb: () => void) => {
              entry(instance).change.push(cb);
              return noop;
            };
          }
          const child = instance[prop as string];
          if (child !== null && typeof child === "object") {
            return proxyFor(child as Record<string, unknown>);
          }
          return undefined;
        },
      },
    );

  const joinQueue: unknown[] = [];
  class FakeClient {
    auth = { token: "" };
    async joinOrCreate(): Promise<unknown> {
      return joinQueue.shift();
    }
    async reconnect(): Promise<unknown> {
      return joinQueue.shift();
    }
  }

  return {
    joinQueue,
    Client: FakeClient,
    getStateCallbacks: () => (instance: Record<string, unknown>) => proxyFor(instance),
    fireChange: (instance: object) => {
      for (const cb of [...entry(instance).change]) cb();
    },
    fireAdd: (collection: object, value: unknown, key: string) => {
      for (const cb of [...entry(collection).add]) cb(value, key);
    },
    fireRemove: (collection: object, value: unknown, key: string) => {
      for (const cb of [...entry(collection).remove]) cb(value, key);
    },
  };
});

vi.mock("@colyseus/sdk", () => ({
  Client: fakeSdk.Client,
  getStateCallbacks: fakeSdk.getStateCallbacks,
}));
vi.mock("../api/records.js", () => ({
  useRecords: {
    getState: () => ({ load: async () => undefined, refetch: async () => undefined }),
  },
}));
vi.mock("../calls/captions/index.js", () => ({
  bindCaptionRoom: () => undefined,
  sendCaption: () => undefined,
}));
vi.mock("../auth/session.js", async () => {
  const { WORKSPACE_ID } = await import("@office/shared");
  return { getAuthToken: async () => "dev:Maya", currentWorkspaceId: () => WORKSPACE_ID };
});

function rawPlayer(id: string, x = 0): RawPlayerState {
  return {
    id,
    userId: `u-${id}`,
    name: id,
    look: { ...DEFAULT_LOOK },
    x,
    z: 0,
    facing: 0,
    pose: "idle",
    speed: 0,
    activity: { kind: "", targetId: "" },
    status: "working",
    zoneId: "",
    lastSeq: 0,
  };
}

function rawNpc(id: string, x = 0): RawNpcState {
  return {
    id,
    name: id,
    look: { ...DEFAULT_LOOK },
    x,
    z: 0,
    facing: 0,
    pose: "idle",
    speed: 0,
  };
}

function fakeRoom(
  sessionId: string,
  players: Map<string, RawPlayerState>,
  npcs: Map<string, RawNpcState>,
): FakeRoom {
  const room: FakeRoom = {
    sessionId,
    reconnectionToken: `tok-${sessionId}`,
    state: { players, npcs },
    reconnection: { enabled: true },
    onMessage: () => undefined,
    send: () => undefined,
    onError: () => undefined,
    onDrop: (cb) => {
      room.dropCb = cb;
    },
    onLeave: () => undefined,
    onStateChange: (cb) => {
      room.stateChangeCbs.push(cb);
    },
    leave: async () => undefined,
    stateChangeCbs: [],
    dropCb: null,
  };
  return room;
}

/** Play the end of a decoded patch: the room signals state changed once. */
function firePatch(room: FakeRoom): void {
  for (const cb of [...room.stateChangeCbs]) cb();
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

async function startWith(room: FakeRoom): Promise<void> {
  fakeSdk.joinQueue.push(room);
  startNet();
  await vi.waitFor(() => expect(useNet.getState().status).toBe("online"));
  await flushMicrotasks();
}

beforeEach(() => {
  stopNet();
  useNet.setState({ status: "offline", selfId: null, players: {}, npcs: {}, chat: [] });
  fakeSdk.joinQueue.length = 0;
});

afterEach(() => {
  stopNet();
});

describe("batched player updates", () => {
  it("publishes a burst of 100 changes once per patch", async () => {
    const players = new Map<string, RawPlayerState>();
    players.set("self-1", rawPlayer("self-1", 1));
    for (let i = 0; i < 100; i += 1) players.set(`p-${i}`, rawPlayer(`p-${i}`, i));
    const room = fakeRoom("self-1", players, new Map());
    await startWith(room);
    await vi.waitFor(() =>
      expect(Object.keys(useNet.getState().players)).toHaveLength(101),
    );

    const before = useNet.getState().players;
    let notifications = 0;
    const unsub = useNet.subscribe(() => {
      notifications += 1;
    });
    try {
      // One patch: every remote moves; the first five also change look and
      // activity in the same patch (parent + nested callbacks per player).
      for (let i = 0; i < 100; i += 1) {
        const raw = players.get(`p-${i}`)!;
        raw.x = i + 1000;
        fakeSdk.fireChange(raw);
        if (i < 5) {
          raw.look.top = "#000001";
          fakeSdk.fireChange(raw.look);
          raw.activity.kind = "seat";
          raw.activity.targetId = "desk-1";
          fakeSdk.fireChange(raw.activity);
        }
      }
      // Nothing is published while the patch is still being applied.
      expect(notifications).toBe(0);
      expect(useNet.getState().players).toBe(before);

      firePatch(room);

      expect(notifications).toBe(1);
      const after = useNet.getState().players;
      expect(after).not.toBe(before);
      for (let i = 0; i < 100; i += 1) {
        expect(after[`p-${i}`].x).toBe(i + 1000);
      }
      for (let i = 0; i < 5; i += 1) {
        expect(after[`p-${i}`].look.top).toBe("#000001");
        expect(after[`p-${i}`].activity).toEqual({ kind: "seat", targetId: "desk-1" });
      }
      // The previous record and its views are untouched snapshots, and the
      // one player the patch did not change keeps the identical view object.
      expect(before["p-0"].x).toBe(0);
      expect(after["self-1"]).toBe(before["self-1"]);

      // A patch with no player changes publishes nothing at all.
      firePatch(room);
      expect(notifications).toBe(1);
      expect(useNet.getState().players).toBe(after);
    } finally {
      unsub();
    }
  });

  it("keeps latestSelf synchronous for prediction while the store waits", async () => {
    const self = rawPlayer("self-1", 1);
    const other = rawPlayer("p-1", 2);
    const room = fakeRoom(
      "self-1",
      new Map([
        ["self-1", self],
        ["p-1", other],
      ]),
      new Map(),
    );
    await startWith(room);
    await vi.waitFor(() => expect(useNet.getState().players["p-1"]).toBeDefined());
    expect(getSelfSnapshot()?.x).toBe(1);

    self.x = 42;
    fakeSdk.fireChange(self);
    // Prediction sees the new snapshot immediately, before the batch closes.
    expect(getSelfSnapshot()?.x).toBe(42);
    expect(useNet.getState().players["self-1"].x).toBe(1);

    self.look.top = "#0000ff";
    fakeSdk.fireChange(self.look);
    expect(getSelfSnapshot()?.look.top).toBe("#0000ff");

    firePatch(room);
    expect(useNet.getState().players["self-1"].x).toBe(42);
    // The published self view is the very object prediction already read.
    expect(useNet.getState().players["self-1"]).toBe(getSelfSnapshot());
  });

  it("preserves join/remove ordering inside one batch", async () => {
    const p1 = rawPlayer("p-1", 1);
    const p2 = rawPlayer("p-2", 2);
    const room = fakeRoom(
      "self-1",
      new Map([
        ["self-1", rawPlayer("self-1", 0)],
        ["p-1", p1],
        ["p-2", p2],
      ]),
      new Map(),
    );
    await startWith(room);
    await vi.waitFor(() => expect(useNet.getState().players["p-2"]).toBeDefined());

    const players = room.state.players;
    const replacement = rawPlayer("p-1", 7);
    const transient = rawPlayer("p-new", 9);
    // Remove then re-add the same id; add then remove a transient id; change
    // then remove another — all in one patch.
    fakeSdk.fireRemove(players, p1, "p-1");
    fakeSdk.fireAdd(players, replacement, "p-1");
    fakeSdk.fireAdd(players, transient, "p-new");
    fakeSdk.fireRemove(players, transient, "p-new");
    p2.x = 99;
    fakeSdk.fireChange(p2);
    fakeSdk.fireRemove(players, p2, "p-2");

    firePatch(room);
    const after = useNet.getState().players;
    expect(after["p-1"].x).toBe(7);
    expect(after["p-new"]).toBeUndefined();
    expect(after["p-2"]).toBeUndefined();
  });

  it("batches NPC changes without touching the players record", async () => {
    const npcA = rawNpc("npc-a", 1);
    const npcB = rawNpc("npc-b", 2);
    const room = fakeRoom(
      "self-1",
      new Map([["self-1", rawPlayer("self-1", 0)]]),
      new Map([
        ["npc-a", npcA],
        ["npc-b", npcB],
      ]),
    );
    await startWith(room);
    await vi.waitFor(() => expect(useNet.getState().npcs["npc-b"]).toBeDefined());

    const playersBefore = useNet.getState().players;
    let notifications = 0;
    const unsub = useNet.subscribe(() => {
      notifications += 1;
    });
    try {
      npcA.x = 10;
      fakeSdk.fireChange(npcA);
      npcB.look.top = "#00ff00";
      fakeSdk.fireChange(npcB.look);
      firePatch(room);

      expect(notifications).toBe(1);
      expect(useNet.getState().npcs["npc-a"].x).toBe(10);
      expect(useNet.getState().npcs["npc-b"].look.top).toBe("#00ff00");
      expect(useNet.getState().players).toBe(playersBefore);
    } finally {
      unsub();
    }
  });

  it("publishes players that already exist when the callbacks register", async () => {
    const room = fakeRoom(
      "self-1",
      new Map([
        ["self-1", rawPlayer("self-1", 3)],
        ["p-1", rawPlayer("p-1", 4)],
      ]),
      new Map([["npc-a", rawNpc("npc-a", 5)]]),
    );
    // No patch fires after attach: the immediate onAdd registrations alone
    // must still reach the store (microtask fallback), as one publication.
    await startWith(room);
    await vi.waitFor(() => {
      expect(useNet.getState().players["p-1"]?.x).toBe(4);
      expect(useNet.getState().npcs["npc-a"]?.x).toBe(5);
    });
    expect(getSelfSnapshot()?.x).toBe(3);
  });

  it("drops queued updates when the socket drops", async () => {
    const p1 = rawPlayer("p-1", 1);
    const room = fakeRoom(
      "self-1",
      new Map([
        ["self-1", rawPlayer("self-1", 0)],
        ["p-1", p1],
      ]),
      new Map(),
    );
    await startWith(room);
    await vi.waitFor(() => expect(useNet.getState().players["p-1"]).toBeDefined());

    let notifications = 0;
    const unsub = useNet.subscribe(() => {
      notifications += 1;
    });
    try {
      p1.x = 55;
      fakeSdk.fireChange(p1);
      room.dropCb?.();
      expect(useNet.getState().status).toBe("reconnecting");
      const afterDrop = notifications;
      await flushMicrotasks();
      // The queued change was discarded with the dead socket, not published.
      expect(notifications).toBe(afterDrop);
      expect(useNet.getState().players["p-1"].x).toBe(1);
    } finally {
      unsub();
    }
  });

  it("never publishes queued updates after teardown", async () => {
    const p1 = rawPlayer("p-1", 1);
    const room = fakeRoom(
      "self-1",
      new Map([
        ["self-1", rawPlayer("self-1", 0)],
        ["p-1", p1],
      ]),
      new Map(),
    );
    await startWith(room);
    await vi.waitFor(() => expect(useNet.getState().players["p-1"]).toBeDefined());

    p1.x = 77;
    fakeSdk.fireChange(p1);
    stopNet();
    expect(useNet.getState().status).toBe("offline");
    expect(getSelfSnapshot()).toBeNull();

    // Even the already-queued microtask and later stale callbacks from the
    // old room must not resurrect anything.
    let notifications = 0;
    const unsub = useNet.subscribe(() => {
      notifications += 1;
    });
    try {
      await flushMicrotasks();
      fakeSdk.fireChange(p1);
      firePatch(room);
      await flushMicrotasks();
      expect(notifications).toBe(0);
      expect(useNet.getState().players).toEqual({});
    } finally {
      unsub();
    }
  });

  it("ignores a replaced room's callbacks and queued flush", async () => {
    const oldSelf = rawPlayer("self-1", 1);
    const oldRemote = rawPlayer("p-old", 2);
    const room1 = fakeRoom(
      "self-1",
      new Map([
        ["self-1", oldSelf],
        ["p-old", oldRemote],
      ]),
      new Map(),
    );
    await startWith(room1);
    await vi.waitFor(() => expect(useNet.getState().players["p-old"]).toBeDefined());

    stopNet();
    const newSelf = rawPlayer("self-2", 5);
    const room2 = fakeRoom(
      "self-2",
      new Map([
        ["self-2", newSelf],
        ["p-new", rawPlayer("p-new", 6)],
      ]),
      new Map(),
    );
    await startWith(room2);
    await vi.waitFor(() => expect(useNet.getState().players["p-new"]).toBeDefined());

    let notifications = 0;
    const unsub = useNet.subscribe(() => {
      notifications += 1;
    });
    try {
      oldRemote.x = 999;
      fakeSdk.fireChange(oldRemote);
      oldSelf.x = 888;
      fakeSdk.fireChange(oldSelf);
      firePatch(room1);
      await flushMicrotasks();

      expect(notifications).toBe(0);
      expect(useNet.getState().players["p-old"]).toBeUndefined();
      expect(useNet.getState().players["p-new"]?.x).toBe(6);
      expect(getSelfSnapshot()?.id).toBe("self-2");
      expect(getSelfSnapshot()?.x).toBe(5);
    } finally {
      unsub();
    }
  });
});
