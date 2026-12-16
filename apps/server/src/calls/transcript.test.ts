import { afterEach, describe, expect, it } from "vitest";
import { Server } from "@colyseus/core";
import { ColyseusTestServer } from "@colyseus/testing";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { OFFICE_WALK, PROTOCOL_VERSION, WORKSPACE_ID, WORLD, zoneAt } from "@office/shared";
import { OfficeRoom } from "../room/office.room.js";
import { getRoom } from "../room/rooms.js";
import {
  CAPTION_RATE_MAX,
  NO_SPEECH_NOTICE,
  TRANSCRIPT_SEGMENTS_MAX,
  TranscriptBuffer,
  assembleTranscript,
  registerCaptionHandlers,
  type ScopedCaptionInput,
  type ScopedCaptionOutcome,
} from "./transcript.js";

// P5-C verification harness, saved to /tmp because P5-C owns only `transcript.ts` on the
// server (see docs/reports/P5-C.md request R4). Restore as
// `apps/server/src/calls/transcript.test.ts` to re-run: 7/7 green on 2026-11-02
// (log: /tmp/p5c-harness.log). R1 is now wired into OfficeRoom.onCreate, so these
// tests drive the real production room directly (no subclass, no manual
// registration — composing twice would double-broadcast every caption).

// `Server.listen()` dynamically imports `@pm2/io` when it resolves (Stats.reset), and the
// import spams the worker's IPC channel with `axm:` messages, which breaks vitest's forks
// pool (see server.test.ts). Swallow only those messages for this file.
const realSend = process.send?.bind(process);
const filteredSend = function (
  this: unknown,
  message: unknown,
  ...rest: never[]
): boolean {
  if (
    message !== null &&
    typeof message === "object" &&
    "type" in message &&
    typeof message.type === "string" &&
    message.type.startsWith("axm:")
  ) {
    return false;
  }
  return realSend?.(message as never, ...(rest as never[])) ?? false;
} as typeof process.send;
process.send = filteredSend;

const LOOK = {
  body: "casual",
  top: "#f2f2ef",
  accent: "#f2f2ef",
  bottom: "#34495e",
  shoes: "#24262a",
  height: 1.68,
} as const;

function joinOptions(displayName: string) {
  return {
    protocol: PROTOCOL_VERSION,
    displayName,
    workspaceId: WORKSPACE_ID,
    look: { ...LOOK },
  };
}

type TestRoom = Awaited<ReturnType<ColyseusTestServer["sdk"]["joinOrCreate"]>>;

/** The production room's caption buffer, reached through the registry (R1 wires it). */
function buffers(): TranscriptBuffer | null {
  const room = getRoom(WORKSPACE_ID) as unknown as { captions?: TranscriptBuffer } | undefined;
  return room?.captions ?? null;
}

async function boot(): Promise<{ gameServer: Server; testServer: ColyseusTestServer }> {
  const gameServer = new Server({ transport: new WebSocketTransport() });
  gameServer.define("office", OfficeRoom).filterBy(["workspaceId"]);
  await gameServer.listen(0);
  const transport = gameServer.transport as unknown as {
    server?: { address(): { port: number } | string | null };
  };
  const address = transport.server?.address();
  if (!address || typeof address === "string") {
    throw new Error("the test server has no port");
  }
  (gameServer as unknown as Record<string, unknown>)["port"] = address.port;
  return { gameServer, testServer: new ColyseusTestServer(gameServer) };
}

async function join(testServer: ColyseusTestServer, name: string): Promise<TestRoom> {
  testServer.sdk.auth.token = `dev:${name}`;
  const room = await testServer.sdk.joinOrCreate("office", joinOptions(name));
  await room.waitForInitialState();
  return room;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(cond: () => boolean, timeoutMs: number, what: string): Promise<void> {
  const start = Date.now();
  for (;;) {
    if (cond()) return;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await sleep(25);
  }
}

const SPAWN = { x: WORLD.spawn.x, z: WORLD.spawn.z };

/** A reachable point in a zone other than the spawn's, with its route length in metres. */
function otherZoneTarget(): { x: number; z: number; zoneId: string } {
  const home = zoneAt(SPAWN.x, SPAWN.z)?.id ?? "";
  for (let r = 1; r <= 40; r += 1) {
    for (let k = 0; k < 24; k += 1) {
      const q = {
        x: SPAWN.x + Math.cos((k / 24) * Math.PI * 2) * r,
        z: SPAWN.z + Math.sin((k / 24) * Math.PI * 2) * r,
      };
      if (!OFFICE_WALK.isWalkable(q.x, q.z)) continue;
      const zid = zoneAt(q.x, q.z)?.id ?? "";
      if (zid === "" || zid === home) continue;
      if (OFFICE_WALK.findPath(SPAWN, q).length === 0) continue;
      return { x: q.x, z: q.z, zoneId: zid };
    }
  }
  throw new Error("no reachable zone found");
}

/** A reachable point inside the given zone, for `teleport_admin`. */
function callableZoneTarget(zoneId: string): { x: number; z: number } {
  for (let r = 1; r <= 40; r += 1) {
    for (let k = 0; k < 24; k += 1) {
      const a = (k / 24) * Math.PI * 2;
      const q = {
        x: SPAWN.x + Math.cos(a) * r,
        z: SPAWN.z + Math.sin(a) * r,
      };
      if (!OFFICE_WALK.isWalkable(q.x, q.z)) continue;
      if (zoneAt(q.x, q.z)?.id !== zoneId) continue;
      if (OFFICE_WALK.findPath(SPAWN, q).length === 0) continue;
      return q;
    }
  }
  throw new Error(`no reachable point in ${zoneId}`);
}

function serverZone(sessionId: string): string | null {
  return getRoom(WORKSPACE_ID)?.state.players.get(sessionId)?.zoneId ?? null;
}

interface SeenCaption {
  name: string;
  text: string;
  final: boolean;
  ts: number;
}

function listen(room: TestRoom): { captions: SeenCaption[]; errors: { code: string }[] } {
  const captions: SeenCaption[] = [];
  const errors: { code: string }[] = [];
  room.onMessage("caption", (message: unknown) => {
    captions.push(message as SeenCaption);
  });
  room.onMessage("error", (message: unknown) => {
    errors.push(message as { code: string });
  });
  return { captions, errors };
}

describe("caption transport", () => {
  let gameServer: Server | null = null;
  let testServer: ColyseusTestServer | null = null;

  // The axm: filter above stays installed for the worker's whole life (see
  // server.test.ts): restoring it around cleanup lets a late pm2 monitor
  // message crash the runner after the tests pass.
  afterEach(async () => {
    if (testServer) {
      await testServer.cleanup().catch(() => undefined);
      testServer = null;
    }
    if (gameServer) {
      await gameServer.gracefullyShutdown(false).catch(() => undefined);
      gameServer = null;
    }
  });

  it("broadcasts a caption to the speaker's zone with the speaker's name", async () => {
    ({ gameServer, testServer } = await boot());
    const maya = await join(testServer, "Maya");
    const arjun = await join(testServer, "Arjun");
    const heardMaya = listen(maya);
    const heardArjun = listen(arjun);

    maya.send("caption_send", { text: "moving go-live", final: false, ts: 11 });
    await waitFor(() => heardArjun.captions.length === 1, 5000, "arjun's caption");
    await waitFor(() => heardMaya.captions.length === 1, 5000, "maya's own caption");

    expect(heardArjun.captions[0]).toEqual({ name: "Maya", text: "moving go-live", final: false, ts: 11 });
    expect(heardMaya.captions[0]).toEqual({ name: "Maya", text: "moving go-live", final: false, ts: 11 });
    // Interim segments are broadcast but never buffered.
    expect(buffers()?.transcript("")).toBe("");
  });

  it("scopes broadcasts and buffers by zone", async () => {
    ({ gameServer, testServer } = await boot());
    const maya = await join(testServer, "Maya");
    const arjun = await join(testServer, "Arjun");
    // Arjun walks to the nearest other zone through the real move path, so the
    // room's own zone tracking (not a test poke the tick would revert) scopes him.
    const target = otherZoneTarget();
    arjun.send("move_target", { seq: 1, x: target.x, z: target.z });
    await waitFor(
      () => serverZone(arjun.sessionId) === target.zoneId,
      60000,
      `arjun reaching ${target.zoneId}`,
    );
    expect(serverZone(maya.sessionId)).not.toBe(target.zoneId);
    const heardMaya = listen(maya);
    const heardArjun = listen(arjun);
    const home = serverZone(maya.sessionId) ?? "";

    maya.send("caption_send", { text: "from the floor", final: true, ts: 21 });
    await waitFor(() => heardMaya.captions.length === 1, 5000, "maya's caption");
    await sleep(300);
    expect(heardArjun.captions).toEqual([]);

    arjun.send("caption_send", { text: "from afar", final: true, ts: 22 });
    await waitFor(() => heardArjun.captions.length === 1, 5000, "arjun's caption");
    await sleep(300);
    expect(heardMaya.captions).toHaveLength(1);

    expect(buffers()?.transcript(home)).toBe("Maya: from the floor");
    expect(buffers()?.transcript(target.zoneId)).toBe("Arjun: from afar");
  });

  it("assembles final segments with speaker names and takes them once", async () => {
    ({ gameServer, testServer } = await boot());
    const maya = await join(testServer, "Maya");
    const arjun = await join(testServer, "Arjun");
    listen(maya);
    listen(arjun);

    maya.send("caption_send", { text: "go-live moves", final: true, ts: 31 });
    arjun.send("caption_send", { text: "i will take the webhook", final: true, ts: 32 });
    await waitFor(
      () => (buffers()?.isEmpty("") ?? true) === false,
      5000,
      "buffered finals",
    );
    await waitFor(
      () => buffers()?.transcript("").split("\n").length === 2,
      5000,
      "both finals",
    );
    expect(buffers()?.transcript("")).toBe(
      "Maya: go-live moves\nArjun: i will take the webhook",
    );
    expect(buffers()?.take("")).toBe(
      "Maya: go-live moves\nArjun: i will take the webhook",
    );
    expect(buffers()?.isEmpty("")).toBe(true);
    expect(buffers()?.take("")).toBeNull();
    expect(NO_SPEECH_NOTICE).toBe("no speech was captured");
  });

  it("rejects invalid captions and rate-limits floods", async () => {
    ({ gameServer, testServer } = await boot());
    const maya = await join(testServer, "Maya");
    const arjun = await join(testServer, "Arjun");
    const heardMaya = listen(maya);
    const heardArjun = listen(arjun);

    maya.send("caption_send", { text: "   ", final: true, ts: 41 });
    await waitFor(() => heardMaya.errors.length === 1, 5000, "invalid_message");
    expect(heardMaya.errors[0].code).toBe("invalid_message");
    await sleep(300);
    expect(heardArjun.captions).toEqual([]);

    for (let i = 0; i < CAPTION_RATE_MAX + 5; i += 1) {
      arjun.send("caption_send", { text: `flood ${i}`, final: false, ts: 100 + i });
    }
    await waitFor(
      () => heardArjun.errors.some((e) => e.code === "rate_limited"),
      5000,
      "rate_limited",
    );
  });

  it("keeps both speakers' finals in the shared session across a disconnect and rejoin (V2-3B.2)", { timeout: 30000 }, async () => {
    ({ gameServer, testServer } = await boot());
    const maya = await join(testServer, "Maya");
    const arjun = await join(testServer, "Arjun");
    listen(maya);
    listen(arjun);
    const room = getRoom(WORKSPACE_ID)!;

    // Teleport both into a callable zone through the real dev-only path,
    // so zone tracking (and session minting) runs server-side.
    const point = callableZoneTarget("acme_room");
    for (const client of [maya, arjun]) {
      client.send("teleport_admin", { x: point.x, z: point.z });
    }
    await waitFor(
      () =>
        serverZone(maya.sessionId) === "acme_room" &&
        serverZone(arjun.sessionId) === "acme_room",
      5000,
      "both speakers in acme_room",
    );
    const sessionId = room.sessionIdForZone("acme_room");
    const mayaUserId = room.state.players.get(maya.sessionId)!.userId;
    const arjunUserId = room.state.players.get(arjun.sessionId)!.userId;
    // Explicit admission per connection (movement alone grants nothing).
    maya.send("call_admit", { zoneId: "acme_room", sessionId });
    arjun.send("call_admit", { zoneId: "acme_room", sessionId });
    const before = Date.now();

    // Scoped sends (V2-3B.2): session/segment/track identity + per-track
    // sequence. Unscoped finals in a callable zone broadcast live but
    // are never stored (proven in the durable describe below).
    const scoped = (
      text: string,
      final: boolean,
      ts: number,
      segmentId: string,
      trackId: string,
      clientSeq: number,
    ) => ({ text, final, ts, sessionId, segmentId, trackId, clientSeq });
    // Interim hypotheses broadcast but never enter the session record.
    maya.send("caption_send", scoped("a half-formed thought", false, 1, "m-seg-1", "track-maya", 1));
    maya.send("caption_send", scoped("before the drop", true, 2, "m-seg-1", "track-maya", 1));
    // A genuine repeated utterance is a second segment, not a duplicate.
    maya.send("caption_send", scoped("before the drop", true, 3, "m-seg-2", "track-maya", 2));
    arjun.send("caption_send", scoped("heard you", true, 4, "a-seg-1", "track-arjun", 1));
    await waitFor(
      () => room.callSessionView("acme_room", sessionId)?.segmentCount === 3,
      5000,
      "first finals in the session transcript",
    );
    expect(room.callSessionView("acme_room", sessionId)?.segmentCount).toBe(3);

    // Maya disconnects and returns as a fresh join (the page-refresh
    // pattern): new connection, same authenticated user, Arjun stays.
    await maya.leave(false);
    await sleep(300);
    const mayaBack = await join(testServer, "Maya");
    listen(mayaBack);
    expect(mayaBack.sessionId).not.toBe(maya.sessionId);
    expect(room.state.players.get(mayaBack.sessionId)?.userId).toBe(mayaUserId);
    mayaBack.send("teleport_admin", { x: point.x, z: point.z });
    await waitFor(() => serverZone(mayaBack.sessionId) === "acme_room", 5000, "maya back in zone");
    // Reconnecting on a fresh connection needs explicit admission again.
    mayaBack.send("call_admit", { zoneId: "acme_room", sessionId });
    // The same logical session is still active: the zone never emptied.
    expect(room.sessionIdForZone("acme_room")).toBe(sessionId);

    // Same track + continuing sequence across the socket change.
    mayaBack.send("caption_send", scoped("after the return", true, 5, "m-seg-3", "track-maya", 3));
    arjun.send("caption_send", scoped("closing words", true, 6, "a-seg-2", "track-arjun", 2));
    await waitFor(
      () => room.callSessionView("acme_room", sessionId)?.segmentCount === 5,
      5000,
      "all finals in the session transcript",
    );

    const view = room.callSessionView("acme_room", sessionId)!;
    expect(view.incomplete).toBe(false);
    expect(view.transcript).toBe(
      [
        "Maya: before the drop",
        "Maya: before the drop",
        "Arjun: heard you",
        "Maya: after the return",
        "Arjun: closing words",
      ].join("\n"),
    );
    // Authenticated identity is stable across the socket change, order
    // and server timestamps are retained, interims are absent.
    expect(view.segments.map((s) => s.userId)).toEqual([
      mayaUserId,
      mayaUserId,
      arjunUserId,
      mayaUserId,
      arjunUserId,
    ]);
    expect(view.segments.map((s) => s.serverSeq)).toEqual([1, 2, 3, 4, 5]);
    expect(view.segments.map((s) => s.name)).toEqual(["Maya", "Maya", "Arjun", "Maya", "Arjun"]);
    for (const segment of view.segments) {
      expect(segment.serverTs).toBeGreaterThanOrEqual(before);
    }
    const stamps = view.segments.map((s) => s.serverTs);
    expect([...stamps].sort((a, b) => a - b)).toEqual(stamps);
    // Callable-zone finals live only in the session transcript, never
    // in the legacy per-zone buffer.
    expect(buffers()?.transcript("acme_room")).toBe("");
    expect(room.callTranscript("acme_room")).toBe(view.transcript);
  });

  it("ignores senders the room does not know, without crashing", () => {
    const sent: { type: string; message: unknown }[] = [];
    const handlers = new Map<string, (client: never, message: unknown) => void>();
    const buffers = new TranscriptBuffer();
    const room = {
      onMessage: (type: string, cb: (client: never, message: unknown) => void) => {
        handlers.set(type, cb);
      },
      clients: [],
      state: { players: new Map() },
    };
    const returned = registerCaptionHandlers(room, buffers);
    expect(returned).toBe(buffers);
    const handler = handlers.get("caption_send");
    expect(handler).toBeDefined();
    handler?.({ sessionId: "ghost", send: () => undefined } as never, {
      text: "boo",
      final: true,
      ts: 1,
    });
    expect(sent).toEqual([]);
    expect(buffers.isEmpty("")).toBe(true);
  });

  it("fences finals out of the buffer after session close while still broadcasting them", async () => {
    const sent: { to: string; type: string; message: unknown }[] = [];
    const handlers = new Map<string, (client: never, message: unknown) => void>();
    const buffers = new TranscriptBuffer();
    const maya = {
      sessionId: "s-maya",
      send: (type: string, message: unknown) => sent.push({ to: "maya", type, message }),
    };
    const arjun = {
      sessionId: "s-arjun",
      send: (type: string, message: unknown) => sent.push({ to: "arjun", type, message }),
    };
    const room = {
      onMessage: (type: string, cb: (client: never, message: unknown) => void) => {
        handlers.set(type, cb);
      },
      clients: [maya, arjun],
      state: {
        players: new Map([
          ["s-maya", { name: "Maya", zoneId: "acme_room" }],
          ["s-arjun", { name: "Arjun", zoneId: "acme_room" }],
        ]),
      },
    };
    // Closed session: the fence refuses buffering for the zone.
    registerCaptionHandlers(room, buffers, { fenceFinal: () => false });
    const handler = handlers.get("caption_send");
    expect(handler).toBeDefined();
    handler?.(maya as never, { text: "late words after close", final: true, ts: 5 });
    // Broadcast live to the zone, but nothing entered any meeting buffer.
    expect(sent.filter((s) => s.type === "caption")).toHaveLength(2);
    expect(buffers.isEmpty("acme_room")).toBe(true);
    handler?.(maya as never, { text: "interim still flows", final: false, ts: 6 });
    expect(sent.filter((s) => s.type === "caption")).toHaveLength(4);
    expect(buffers.isEmpty("acme_room")).toBe(true);
  });
});

describe("durable scoped captions (V2-3B.2)", () => {
  let gameServer: Server | null = null;
  let testServer: ColyseusTestServer | null = null;
  afterEach(async () => {
    if (testServer) {
      await testServer.cleanup().catch(() => undefined);
      testServer = null;
    }
    if (gameServer) {
      await gameServer.gracefullyShutdown(false).catch(() => undefined);
      gameServer = null;
    }
  });

  async function inAcme(name: string): Promise<TestRoom> {
    const client = await join(testServer!, name);
    const point = callableZoneTarget("acme_room");
    client.send("teleport_admin", { x: point.x, z: point.z });
    await waitFor(() => serverZone(client.sessionId) === "acme_room", 5000, `${name} in acme_room`);
    return client;
  }

  it("acks duplicate retries once, rejects conflicts, keeps genuine repeats", { timeout: 30000 }, async () => {
    ({ gameServer, testServer } = await boot());
    const maya = await inAcme("Maya");
    await inAcme("Arjun");
    const room = getRoom(WORKSPACE_ID)!;
    const sessionId = room.sessionIdForZone("acme_room");
    maya.send("call_admit", { zoneId: "acme_room", sessionId });
    const acks: Record<string, unknown>[] = [];
    maya.onMessage("caption_ack", (m: unknown) => acks.push(m as Record<string, unknown>));
    const seg = (text: string, segmentId: string, clientSeq: number) => ({
      text, final: true, ts: clientSeq, sessionId, segmentId, trackId: "track-maya", clientSeq,
    });

    maya.send("caption_send", seg("deadline moves", "m-1", 1));
    await waitFor(() => acks.some((a) => a["status"] === "stored"), 5000, "stored ack");
    expect(acks[0]).toMatchObject({ status: "stored", segmentId: "m-1", serverSeq: 1 });

    // Retry of the exact same segment: duplicate ack, still one segment.
    maya.send("caption_send", seg("deadline moves", "m-1", 1));
    await waitFor(() => acks.some((a) => a["status"] === "duplicate"), 5000, "duplicate ack");
    await sleep(200);
    expect(room.callSessionView("acme_room", sessionId)?.segmentCount).toBe(1);

    // Same segment id with different words: conflict, nothing stored.
    maya.send("caption_send", seg("tampered words", "m-1", 1));
    await waitFor(() => acks.some((a) => a["status"] === "conflict"), 5000, "conflict ack");
    expect(room.callSessionView("acme_room", sessionId)?.segmentCount).toBe(1);

    // Same words, new segment id + next seq: genuine repeat, stored.
    maya.send("caption_send", seg("deadline moves", "m-2", 2));
    await waitFor(
      () => room.callSessionView("acme_room", sessionId)?.segmentCount === 2,
      5000,
      "repeat stored",
    );
    expect(room.callSessionView("acme_room", sessionId)?.transcript).toBe(
      "Maya: deadline moves\nMaya: deadline moves",
    );
  });

  it("fences stale-session packets and unscoped legacy finals out of durable storage", { timeout: 30000 }, async () => {
    ({ gameServer, testServer } = await boot());
    const maya = await inAcme("Maya");
    const arjun = await inAcme("Arjun");
    const room = getRoom(WORKSPACE_ID)!;
    const heardArjun = listen(arjun);
    const announcements: Record<string, unknown>[] = [];
    maya.onMessage("call_session", (m: unknown) => announcements.push(m as Record<string, unknown>));
    const first = room.sessionIdForZone("acme_room");
    maya.send("call_admit", { zoneId: "acme_room", sessionId: first });
    arjun.send("call_admit", { zoneId: "acme_room", sessionId: first });
    maya.send("caption_send", {
      text: "first meeting words", final: true, ts: 1,
      sessionId: first, segmentId: "m-1", trackId: "track-maya", clientSeq: 1,
    });
    await waitFor(
      () => room.callSessionView("acme_room", first)?.segmentCount === 1,
      5000,
      "first segment stored",
    );

    // Close the session (the live-end path): clients are told to stop.
    expect(room.closeCallSession("acme_room", first)).toBe(true);
    await waitFor(
      () => announcements.some((a) => a["sessionId"] === first && a["state"] === "closed"),
      5000,
      "closed announcement",
    );
    const heardBefore = heardArjun.captions.length;

    // A late packet from the closed session: not stored, not broadcast.
    maya.send("caption_send", {
      text: "late words from closed session", final: true, ts: 2,
      sessionId: first, segmentId: "m-2", trackId: "track-maya", clientSeq: 2,
    });
    await sleep(400);
    expect(heardArjun.captions.length).toBe(heardBefore);
    expect(room.callSessionView("acme_room", first)).toBeUndefined();

    // Room reuse: a successor session mints; old packets still cannot enter.
    const successor = room.sessionIdForZone("acme_room");
    expect(successor).not.toBe(first);
    maya.send("call_admit", { zoneId: "acme_room", sessionId: successor });
    maya.send("caption_send", {
      text: "successor words", final: true, ts: 3,
      sessionId: successor, segmentId: "m-1", trackId: "track-maya", clientSeq: 1,
    });
    await waitFor(
      () => room.callSessionView("acme_room", successor)?.segmentCount === 1,
      5000,
      "successor segment stored",
    );
    maya.send("caption_send", {
      text: "stale packet for successor", final: true, ts: 4,
      sessionId: first, segmentId: "m-9", trackId: "track-maya", clientSeq: 9,
    });
    await sleep(400);
    expect(room.callSessionView("acme_room", successor)?.segmentCount).toBe(1);

    // Legacy unscoped final in a callable zone (lead correction): fail
    // closed — no broadcast to anyone in the zone, nothing stored.
    const heardNow = heardArjun.captions.length;
    maya.send("caption_send", { text: "legacy live words", final: true, ts: 5 });
    await sleep(400);
    expect(heardArjun.captions.length).toBe(heardNow);
    expect(room.callSessionView("acme_room", successor)?.segmentCount).toBe(1);
    expect(buffers()?.transcript("acme_room")).toBe("");
  });
});

describe("scoped dispatch fencing (lead review: immutable routing)", () => {
  interface FakePlayer { name: string; zoneId: string; userId: string }
  interface FakeClient { sessionId: string; send: (type: string, message: unknown) => void }

  function deferred() {
    let release!: () => void;
    const promise = new Promise<void>((resolve) => { release = resolve; });
    return { promise, release };
  }

  function makeWorld() {
    const sent: { to: string; type: string; message: unknown }[] = [];
    const players = new Map<string, FakePlayer>([
      ["c-maya", { name: "Maya", zoneId: "acme_room", userId: "dev-maya" }],
      ["c-arjun", { name: "Arjun", zoneId: "acme_room", userId: "dev-arjun" }],
      ["c-out", { name: "Outsider", zoneId: "acme_room", userId: "dev-out" }],
      ["c-zed", { name: "Zed", zoneId: "project_room", userId: "dev-zed" }],
    ]);
    const clients: FakeClient[] = [...players.keys()].map((sessionId) => ({
      sessionId,
      send: (type: string, message: unknown) => { sent.push({ to: sessionId, type, message }); },
    }));
    const handlers = new Map<string, (client: FakeClient, message: unknown) => void>();
    const room = {
      onMessage: (type: string, cb: (client: FakeClient, message: unknown) => void) => {
        handlers.set(type, cb);
      },
      clients,
      state: { players },
    };
    const activeByZone = new Map([["acme_room", "live:a"], ["project_room", "live:b"]]);
    // Admissions are per connection: maya+arjun admitted to A, zed (+maya) to B.
    const admitted = new Set<string>([
      "live:a:c-maya", "live:a:c-arjun", "live:b:c-zed", "live:b:c-maya",
    ]);
    const gates = { sender: deferred(), exact: deferred() };
    const entered = { sender: deferred(), exact: deferred(), append: deferred() };
    let senderCalls = 0;
    const appendCalls: ScopedCaptionInput[] = [];
    const buffers = new TranscriptBuffer();
    registerCaptionHandlers(room as never, buffers, {
      isCallableZone: (zoneId) => zoneId === "acme_room" || zoneId === "project_room",
      isBoundToSession: (_zone, sessionId, _userId, connectionId) =>
        admitted.has(`${sessionId}:${connectionId}`),
      isExactActiveSession: async (zoneId, sessionId) => {
        entered.exact.release();
        await gates.exact.promise;
        return activeByZone.get(zoneId) === sessionId;
      },
      isScopedSenderCurrent: async (input: ScopedCaptionInput, clientSessionId: string) => {
        senderCalls += 1;
        if (senderCalls === 1) {
          entered.sender.release();
          await gates.sender.promise;
        }
        const player = players.get(clientSessionId);
        return !!player && player.zoneId === input.zoneId &&
          player.userId === input.userId &&
          admitted.has(`${input.sessionId}:${clientSessionId}`) &&
          activeByZone.get(input.zoneId) === input.sessionId;
      },
      onScopedCaption: async (input: ScopedCaptionInput): Promise<ScopedCaptionOutcome> => {
        appendCalls.push(input);
        entered.append.release();
        return { accepted: true, status: "stored", serverSeq: 1 };
      },
    });
    const handler = handlers.get("caption_send")!;
    const maya = clients[0]!;
    const scopedFinal = {
      text: "words for A", final: true, ts: 1,
      sessionId: "live:a", segmentId: "m-1", trackId: "track-maya", clientSeq: 1,
    };
    const captionsTo = (clientId: string) =>
      sent.filter((s) => s.to === clientId && s.type === "caption");
    const acksTo = (clientId: string) =>
      sent.filter((s) => s.to === clientId && s.type === "caption_ack")
        .map((s) => s.message as Record<string, unknown>);
    return { players, sent, buffers, activeByZone, admitted, gates, entered, appendCalls, handler, maya, scopedFinal, captionsTo, acksTo };
  }

  it("delivers to bound same-session recipients including sender echo", async () => {
    const w = makeWorld();
    w.handler(w.maya as never, w.scopedFinal);
    await w.entered.sender.promise;
    w.gates.sender.release();
    await w.entered.exact.promise;
    w.gates.exact.release();
    await waitFor(() => w.acksTo("c-maya").length === 1, 5000, "stored ack");
    expect(w.appendCalls).toHaveLength(1);
    expect(w.captionsTo("c-maya")).toHaveLength(1); // sender echo
    expect(w.captionsTo("c-arjun")).toHaveLength(1); // bound participant
    expect(w.captionsTo("c-out")).toHaveLength(0); // same zone, unbound
    expect(w.captionsTo("c-zed")).toHaveLength(0); // other room/session
    expect(w.acksTo("c-maya")[0]).toMatchObject({ status: "stored", sessionId: "live:a" });
  });

  it("gates storage when the sender switches room while queued", async () => {
    const w = makeWorld();
    w.handler(w.maya as never, w.scopedFinal);
    await w.entered.sender.promise;
    w.players.get("c-maya")!.zoneId = "project_room"; // walks out mid-flight
    w.gates.sender.release();
    await waitFor(() => w.acksTo("c-maya").length === 1, 5000, "rejected ack");
    expect(w.appendCalls).toHaveLength(0); // never stored
    expect(w.acksTo("c-maya")[0]).toMatchObject({ status: "rejected", reason: "stale_sender" });
    expect(w.captionsTo("c-arjun")).toHaveLength(0);
    expect(w.captionsTo("c-zed")).toHaveLength(0);
    expect(w.captionsTo("c-maya")).toHaveLength(0);
  });

  it("gates storage when the session rotates while queued", async () => {
    const w = makeWorld();
    w.handler(w.maya as never, w.scopedFinal);
    await w.entered.sender.promise;
    w.activeByZone.set("acme_room", "live:successor");
    w.gates.sender.release();
    await waitFor(() => w.acksTo("c-maya").length === 1, 5000, "rejected ack");
    expect(w.appendCalls).toHaveLength(0);
    expect(w.acksTo("c-maya")[0]).toMatchObject({ status: "rejected", reason: "stale_sender" });
    expect(w.sent.filter((s) => s.type === "caption")).toHaveLength(0);
  });

  it("fails dispatch closed on rotation after commit but still acks the sender", async () => {
    const w = makeWorld();
    w.handler(w.maya as never, w.scopedFinal);
    await w.entered.sender.promise;
    w.gates.sender.release();
    await w.entered.exact.promise; // append committed; dispatch gate pending
    expect(w.appendCalls).toHaveLength(1);
    w.activeByZone.set("acme_room", "live:successor"); // rotate before dispatch
    w.gates.exact.release();
    await waitFor(() => w.acksTo("c-maya").length === 1, 5000, "stored ack");
    expect(w.acksTo("c-maya")[0]).toMatchObject({ status: "stored", sessionId: "live:a", serverSeq: 1 });
    expect(w.sent.filter((s) => s.type === "caption")).toHaveLength(0); // no leak to A or successor
  });

  it("a bystander who knows the session id but never admitted stores and broadcasts nothing", async () => {
    const w = makeWorld();
    const outsider = { sessionId: "c-out", send: (type: string, message: unknown) => { w.sent.push({ to: "c-out", type, message }); } };
    w.handler(outsider as never, {
      ...w.scopedFinal, text: "forged words", segmentId: "z-1", trackId: "track-out",
    });
    await w.entered.sender.promise;
    w.gates.sender.release();
    await waitFor(() => w.acksTo("c-out").length === 1, 5000, "forged rejected ack");
    expect(w.appendCalls).toHaveLength(0);
    expect(w.acksTo("c-out")[0]).toMatchObject({ status: "rejected" });
    expect(w.sent.filter((s) => s.type === "caption")).toHaveLength(0);
    void w.maya;
  });

  it("unscoped legacy in a callable zone reaches nobody and stores nothing; non-call legacy unchanged", async () => {
    const w = makeWorld();
    w.handler(w.maya as never, { text: "legacy callable words", final: true, ts: 2 });
    expect(w.sent).toHaveLength(0);
    expect(w.buffers.isEmpty("acme_room")).toBe(true);

    w.players.get("c-maya")!.zoneId = "library";
    w.players.get("c-arjun")!.zoneId = "library";
    w.handler(w.maya as never, { text: "open floor words", final: true, ts: 3 });
    expect(w.captionsTo("c-maya")).toHaveLength(1);
    expect(w.captionsTo("c-arjun")).toHaveLength(1);
    expect(w.buffers.transcript("library")).toBe("Maya: open floor words");
  });
});

describe("TranscriptBuffer", () => {
  it("formats lines as speaker-prefixed text in arrival order", () => {
    expect(
      assembleTranscript([
        { name: "Maya", text: "one", ts: 2 },
        { name: "Arjun", text: "two", ts: 1 },
      ]),
    ).toBe("Maya: one\nArjun: two");
    expect(assembleTranscript([])).toBe("");
  });

  // The legacy per-zone buffer (non-call zones since V2-3B.2) keeps its
  // pre-existing cap; callable-zone session transcripts never drop
  // silently — see sessionTranscript.test.ts.
  it("caps each zone's legacy buffer at the newest segments", () => {
    const buffers = new TranscriptBuffer();
    for (let i = 0; i < TRANSCRIPT_SEGMENTS_MAX + 10; i += 1) {
      buffers.addFinal("", { name: "Maya", text: `line ${i}`, ts: i });
    }
    const lines = buffers.transcript("").split("\n");
    expect(lines).toHaveLength(TRANSCRIPT_SEGMENTS_MAX);
    expect(lines[0]).toBe("Maya: line 10");
    buffers.clear("");
    expect(buffers.isEmpty("")).toBe(true);
    expect(buffers.transcript("")).toBe("");
  });
});
