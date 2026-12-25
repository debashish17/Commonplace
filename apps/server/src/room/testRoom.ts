import { Server } from "@colyseus/core";
import { ColyseusTestServer } from "@colyseus/testing";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { PROTOCOL_VERSION } from "@office/shared";
import type { AccessConfig } from "../access/identity.js";
import { defineOffice } from "../server.js";
import { OfficeRoom, type OfficeServices } from "./office.room.js";

/** A real office on a free port for the room's tests: media off, no database unless given one. */

// `Server.listen()` imports `@pm2/io`, which sends `axm:` IPC messages that break vitest's forks
// pool. Swallow only those.
const realSend = process.send?.bind(process);
process.send = function (message: unknown, ...rest: never[]): boolean {
  if (message && typeof message === "object" && "type" in message) {
    const t = (message as { type: unknown }).type;
    if (typeof t === "string" && t.startsWith("axm:")) return false;
  }
  return realSend?.(message as never, ...(rest as never[])) ?? false;
} as typeof process.send;

export type TestRoom = Awaited<ReturnType<ColyseusTestServer["sdk"]["joinOrCreate"]>>;

let testServer: ColyseusTestServer | null = null;

export async function boot(services: Partial<OfficeServices> = {}, access: AccessConfig = { allowNameJoin: true }): Promise<ColyseusTestServer> {
  OfficeRoom.liveKit = null; // media off in tests: tokens come back null
  OfficeRoom.lastWordsMs = 0; // a meeting is handed over as it ends
  OfficeRoom.access = access;
  OfficeRoom.services = { sql: null, chat: null, meetings: null, journal: null, ...services };
  const gameServer = new Server({ transport: new WebSocketTransport() });
  defineOffice(gameServer);
  await gameServer.listen(0);
  const address = (gameServer.transport as unknown as { server?: { address(): { port: number } } }).server?.address();
  if (!address) throw new Error("the test server has no port");
  (gameServer as unknown as Record<string, unknown>)["port"] = address.port;
  testServer = new ColyseusTestServer(gameServer);
  return testServer;
}

export async function shutdown(): Promise<void> {
  await testServer?.cleanup().catch(() => undefined);
  testServer = null;
}

export async function join(server: ColyseusTestServer, name: string): Promise<TestRoom> {
  const room = await server.sdk.joinOrCreate("office", { protocol: PROTOCOL_VERSION, displayName: name, userId: `u_${name.toLowerCase()}_test` });
  await room.waitForInitialState();
  return room;
}

export function serverRoom(server: ColyseusTestServer, room: TestRoom): OfficeRoom {
  return server.getRoomById(room.roomId) as unknown as OfficeRoom;
}

export async function waitFor(cond: () => boolean, what: string, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 30));
  }
}

export const settle = (ms = 150): Promise<void> => new Promise((r) => setTimeout(r, ms));
