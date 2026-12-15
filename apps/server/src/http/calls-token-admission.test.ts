import { randomBytes } from "node:crypto";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WORKSPACE_ID } from "@office/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildDeps } from "../deps.js";
import { loadEnv } from "../env.js";
import { CallSessionRegistry } from "../calls/session.js";
import { SessionTranscriptStore } from "../calls/sessionTranscript.js";
import type { OfficeRoom } from "../room/office.room.js";
import { registerRoom, unregisterRoom } from "../room/rooms.js";
import { httpRoutes } from "./routes.js";

/**
 * Lead correction (3a13b63): requesting a call token must not bind
 * participant history. Only the explicit post-connect `call_admit`
 * grants participant + admission (covered by the real-room and
 * integrated proofs). This test pins the real HTTP route: a token
 * response surfaces the session id but binds nothing in-memory.
 */

const servers: Server[] = [];
const rooms: OfficeRoom[] = [];
afterEach(async () => {
  while (rooms.length > 0) unregisterRoom(WORKSPACE_ID, rooms.pop()!);
  while (servers.length > 0) {
    const server = servers.pop()!;
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

function liveEnv() {
  return {
    LIVEKIT_URL: "https://calls.example.test",
    // Test-only credentials generated in-code: never real keys.
    LIVEKIT_API_KEY: `test-key-${randomBytes(4).toString("hex")}`,
    LIVEKIT_API_SECRET: randomBytes(32).toString("base64"),
  };
}

async function boot() {
  const deps = buildDeps(loadEnv(liveEnv()));
  const store = new SessionTranscriptStore();
  const registry = new CallSessionRegistry(() => undefined, () => "", () => 1_000_000, {
    store,
    workspaceId: () => WORKSPACE_ID,
  });
  const room = {
    state: {
      players: new Map([
        ["conn-maya", { userId: "dev-maya", name: "Maya", zoneId: "acme_room" }],
      ]),
    },
    broadcast: () => undefined,
    sessionIdForZone: (zoneId: string) => registry.ensure(zoneId).id,
    callSession: (zoneId: string) => registry.current(zoneId),
    callTranscript: () => "",
    callSessionForKey: (zoneId: string, sessionId: string) =>
      registry.lookupWithTranscript(zoneId, sessionId),
    closeCallSession: (zoneId: string, sessionId: string) => registry.close(zoneId, sessionId),
  } as unknown as OfficeRoom;
  registerRoom(WORKSPACE_ID, room);
  rooms.push(room);
  const app = express();
  app.use(express.json());
  httpRoutes(app, deps);
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, registry, store };
}

describe("POST /calls/token binds no participant history (lead correction)", () => {
  it("surfaces the session id without binding the requester as a participant", async () => {
    const { base, registry, store } = await boot();
    const res = await fetch(`${base}/calls/token`, {
      method: "POST",
      headers: { Authorization: "Bearer dev:Maya", "Content-Type": "application/json" },
      body: JSON.stringify({ zoneId: "acme_room" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { url: string; token: string; sessionId?: string };
    expect(body.url).toBe("https://calls.example.test");
    expect(body.token.length).toBeGreaterThan(0);
    expect(body.sessionId).toBeDefined();
    // The session exists (minted for the token), but Maya is NOT a
    // participant yet: history/delivery require call_admit after connect.
    expect(registry.activeSession("acme_room")?.id).toBe(body.sessionId);
    expect(
      store.isParticipant(
        { workspaceId: WORKSPACE_ID, zoneId: "acme_room", sessionId: body.sessionId! },
        "dev-maya",
      ),
    ).toBe(false);
    expect(
      store.view({ workspaceId: WORKSPACE_ID, zoneId: "acme_room", sessionId: body.sessionId! })
        ?.participantUserIds,
    ).toEqual([]);

    // A second token request reuses the same session and still binds nothing.
    const again = await fetch(`${base}/calls/token`, {
      method: "POST",
      headers: { Authorization: "Bearer dev:Maya", "Content-Type": "application/json" },
      body: JSON.stringify({ zoneId: "acme_room" }),
    });
    const againBody = (await again.json()) as { sessionId?: string };
    expect(againBody.sessionId).toBe(body.sessionId);
    expect(
      store.isParticipant(
        { workspaceId: WORKSPACE_ID, zoneId: "acme_room", sessionId: body.sessionId! },
        "dev-maya",
      ),
    ).toBe(false);
  });
});
