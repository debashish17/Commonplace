import { afterEach, describe, expect, it } from "vitest";
import { Server } from "@colyseus/core";
import { ColyseusTestServer } from "@colyseus/testing";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { CLIENT_MESSAGE, PROTOCOL_VERSION, SERVER_MESSAGE, WORLD, dmChannel, type CallToken, type ChatMessage } from "@office/shared";
import { OfficeRoom } from "./office.room.js";

// `Server.listen()` imports `@pm2/io`, which sends `axm:` IPC messages that break vitest's forks
// pool. Swallow only those for this file.
const realSend = process.send?.bind(process);
process.send = function (message: unknown, ...rest: never[]): boolean {
  if (message && typeof message === "object" && "type" in message) {
    const t = (message as { type: unknown }).type;
    if (typeof t === "string" && t.startsWith("axm:")) return false;
  }
  return realSend?.(message as never, ...(rest as never[])) ?? false;
} as typeof process.send;

type TestRoom = Awaited<ReturnType<ColyseusTestServer["sdk"]["joinOrCreate"]>>;

let testServer: ColyseusTestServer | null = null;

async function boot(): Promise<ColyseusTestServer> {
  OfficeRoom.liveKit = null; // media off in tests: tokens come back null
  const gameServer = new Server({ transport: new WebSocketTransport() });
  gameServer.define("office", OfficeRoom);
  await gameServer.listen(0);
  const address = (gameServer.transport as unknown as { server?: { address(): { port: number } } })
    .server?.address();
  if (!address) throw new Error("the test server has no port");
  (gameServer as unknown as Record<string, unknown>)["port"] = address.port;
  testServer = new ColyseusTestServer(gameServer);
  return testServer;
}

async function join(server: ColyseusTestServer, name: string): Promise<TestRoom> {
  const room = await server.sdk.joinOrCreate("office", { protocol: PROTOCOL_VERSION, displayName: name, userId: `u_${name.toLowerCase()}_test` });
  await room.waitForInitialState();
  return room;
}

function serverRoom(server: ColyseusTestServer, room: TestRoom): OfficeRoom {
  return server.getRoomById(room.roomId) as unknown as OfficeRoom;
}

async function waitFor(cond: () => boolean, what: string, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 30));
  }
}

afterEach(async () => {
  await testServer?.cleanup().catch(() => undefined);
  testServer = null;
});

describe("OfficeRoom", () => {
  it("puts two people in one room at the spawn, apart", async () => {
    const server = await boot();
    const a = await join(server, "Maya");
    const b = await join(server, "Arjun");
    expect(b.roomId).toBe(a.roomId);
    const players = serverRoom(server, a).state.players;
    const pa = players.get(a.sessionId)!;
    const pb = players.get(b.sessionId)!;
    expect(pa.name).toBe("Maya");
    expect(Math.hypot(pa.x - WORLD.spawn.x, pa.z - WORLD.spawn.z)).toBeLessThan(0.01);
    expect(Math.hypot(pa.x - pb.x, pa.z - pb.z)).toBeGreaterThan(0.5);
  });

  it("refuses another protocol version and bad join options", async () => {
    const server = await boot();
    await expect(
      server.sdk.joinOrCreate("office", { protocol: PROTOCOL_VERSION + 1, displayName: "Maya", userId: "u_maya_test" }),
    ).rejects.toThrow(/protocol_mismatch/);
    await expect(
      server.sdk.joinOrCreate("office", { protocol: PROTOCOL_VERSION, displayName: "", userId: "u_maya_test" }),
    ).rejects.toThrow(/invalid_message/);
  });

  it("moves a player on held keys and acknowledges the seq", async () => {
    const server = await boot();
    const a = await join(server, "Maya");
    const player = serverRoom(server, a).state.players.get(a.sessionId)!;
    const start = { x: player.x, z: player.z };
    for (let seq = 1; seq <= 10; seq += 1) {
      a.send(CLIENT_MESSAGE.moveIntent, { seq, dx: 0, dz: -1, run: false });
    }
    await waitFor(() => player.lastSeq === 10, "lastSeq 10");
    a.send(CLIENT_MESSAGE.moveIntent, { seq: 11, dx: 0, dz: 0, run: false });
    await waitFor(() => player.lastSeq === 11 && player.pose === "stand", "stop");
    expect(Math.hypot(player.x - start.x, player.z - start.z)).toBeGreaterThan(0.2);
  });

  it("walks to a clicked floor point and ignores malformed moves", async () => {
    const server = await boot();
    const a = await join(server, "Maya");
    const player = serverRoom(server, a).state.players.get(a.sessionId)!;
    a.send(CLIENT_MESSAGE.moveIntent, { seq: 1, dx: 5, dz: 0, run: false });
    const target = { x: WORLD.spawn.x, z: WORLD.spawn.z - 2 };
    a.send(CLIENT_MESSAGE.moveTarget, { seq: 2, ...target });
    await waitFor(() => Math.hypot(player.x - target.x, player.z - target.z) < 0.2, "arrival");
    expect(player.lastSeq).toBe(2);
  });

  it("removes a player who leaves for good", async () => {
    const server = await boot();
    const a = await join(server, "Maya");
    const b = await join(server, "Arjun");
    const room = serverRoom(server, a);
    await b.leave(true);
    await waitFor(() => room.state.players.size === 1, "leave");
  });

  it("rings, connects and grants media access over the socket (no media server: null token)", async () => {
    const server = await boot();
    const a = await join(server, "Maya");
    const b = await join(server, "Arjun");
    const rings: { callId: string }[] = [];
    const tokens: CallToken[] = [];
    b.onMessage(SERVER_MESSAGE.ring, (m: { callId: string }) => rings.push(m));
    a.onMessage(SERVER_MESSAGE.token, (m: CallToken) => tokens.push(m));
    b.onMessage(SERVER_MESSAGE.token, (m: CallToken) => tokens.push(m));
    a.send(CLIENT_MESSAGE.callStart, { to: b.sessionId });
    await waitFor(() => rings.length === 1, "ring");
    b.send(CLIENT_MESSAGE.callAnswer, { callId: rings[0].callId, accept: true });
    const room = serverRoom(server, a);
    await waitFor(() => room.state.calls.get(rings[0].callId)?.members.length === 2, "call of two");
    await waitFor(() => tokens.length === 2, "tokens");
    expect(tokens.every((t) => t.token === null && t.url === null)).toBe(true);
    a.send(CLIENT_MESSAGE.callLeave, {});
    await waitFor(() => room.state.calls.size === 0, "call ended");
  });

  it("delivers #office to everyone and a DM only to its two people", async () => {
    const server = await boot();
    const a = await join(server, "Maya");
    const b = await join(server, "Arjun");
    const c = await join(server, "Priya");
    const got: Record<string, ChatMessage[]> = { a: [], b: [], c: [] };
    a.onMessage(SERVER_MESSAGE.chat, (m: ChatMessage) => got.a.push(m));
    b.onMessage(SERVER_MESSAGE.chat, (m: ChatMessage) => got.b.push(m));
    c.onMessage(SERVER_MESSAGE.chat, (m: ChatMessage) => got.c.push(m));
    a.send(CLIENT_MESSAGE.chatSend, { channel: "office", text: "morning all" });
    await waitFor(() => got.c.length === 1 && got.b.length === 1 && got.a.length === 1, "office message");
    a.send(CLIENT_MESSAGE.chatSend, { channel: dmChannel("u_maya_test", "u_arjun_test"), text: "quick call?" });
    await waitFor(() => got.b.length === 2 && got.a.length === 2, "dm");
    await new Promise((r) => setTimeout(r, 150));
    expect(got.c).toHaveLength(1);
    const history: { channel: string; messages: ChatMessage[] }[] = [];
    c.onMessage(SERVER_MESSAGE.chatHistory, (m: { channel: string; messages: ChatMessage[] }) => history.push(m));
    c.send(CLIENT_MESSAGE.chatHistory, { channel: "office" });
    await waitFor(() => history.length === 1, "history");
    expect(history[0].messages.map((m) => m.text)).toEqual(["morning all"]);
  });
});
