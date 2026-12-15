import { randomBytes } from "node:crypto";
import { TokenVerifier } from "livekit-server-sdk";
import { WORKSPACE_ID } from "@office/shared";
import { describe, expect, it } from "vitest";
import type { Env } from "../env.js";
import { loadEnv } from "../env.js";
import type { OfficeRoom } from "../room/office.room.js";
import { registerRoom, unregisterRoom } from "../room/rooms.js";
import { CallSessionRegistry } from "./session.js";
import {
  CallForbiddenError,
  CallsOffError,
  callsEnabled,
  issueCallToken,
  liveCallSessionId,
  liveKitRoomName,
  type PlayerZoneLookup,
} from "./tokens.js";

const CLAIMS = { userId: "dev-maya", name: "Maya", workspaceId: "northwind-demo" };

/** Test-only LiveKit credentials, generated in-code: never real keys, never committed. */
function liveEnv(): { env: Env; apiKey: string; apiSecret: string } {
  const apiKey = `test-key-${randomBytes(4).toString("hex")}`;
  const apiSecret = randomBytes(32).toString("base64");
  const env = loadEnv({
    LIVEKIT_URL: "https://calls.example.test",
    LIVEKIT_API_KEY: apiKey,
    LIVEKIT_API_SECRET: apiSecret,
  });
  return { env, apiKey, apiSecret };
}

function atZone(zoneId: string | null): PlayerZoneLookup {
  return () => zoneId;
}

describe("liveKitRoomName", () => {
  it("names one LiveKit room per workspace zone", () => {
    expect(liveKitRoomName("northwind-demo", "acme_room")).toBe("northwind-demo--acme_room");
  });
});

describe("callsEnabled", () => {
  it("is off without keys and on with all three LIVEKIT_* set", () => {
    expect(callsEnabled(loadEnv({}))).toBe(false);
    expect(callsEnabled(liveEnv().env)).toBe(true);
  });

  it("is off when any one of the three is missing", () => {
    const { apiKey, apiSecret } = liveEnv();
    expect(
      callsEnabled(loadEnv({ LIVEKIT_URL: "https://calls.example.test", LIVEKIT_API_KEY: apiKey })),
    ).toBe(false);
    expect(
      callsEnabled(
        loadEnv({ LIVEKIT_API_KEY: apiKey, LIVEKIT_API_SECRET: apiSecret }),
      ),
    ).toBe(false);
    expect(
      callsEnabled(
        loadEnv({ LIVEKIT_URL: "https://calls.example.test", LIVEKIT_API_SECRET: apiSecret }),
      ),
    ).toBe(false);
  });
});

describe("issueCallToken", () => {
  it.each(["acme_room", "project_room", "meeting_a"])(
    "issues a token for the caller's %s, scoped to that room only",
    async (zoneId) => {
      const { env, apiKey, apiSecret } = liveEnv();
      const seen: { workspaceId: string; userId: string }[] = [];
      const lookup: PlayerZoneLookup = (workspaceId, userId) => {
        seen.push({ workspaceId, userId });
        return zoneId;
      };
      const result = await issueCallToken({ env, claims: CLAIMS, zoneId, playerZone: lookup });
      expect(result.url).toBe("https://calls.example.test");
      // The workspace comes from the verified token, never the client.
      expect(seen).toEqual([{ workspaceId: CLAIMS.workspaceId, userId: CLAIMS.userId }]);

      const grants = await new TokenVerifier(apiKey, apiSecret).verify(result.token);
      expect(grants.sub).toBe(CLAIMS.userId);
      expect(grants.name).toBe(CLAIMS.name);
      expect(grants.video).toMatchObject({
        roomJoin: true,
        room: `${CLAIMS.workspaceId}--${zoneId}`,
        canPublish: true,
        canSubscribe: true,
      });
      // Join, publish and subscribe for that one room: nothing else.
      expect(grants.video?.roomCreate).toBeFalsy();
      expect(grants.video?.roomAdmin).toBeFalsy();
      expect(grants.video?.roomList).toBeFalsy();
      expect(grants.video?.roomRecord).toBeFalsy();
      // A one-hour TTL: exp is an hour after now, give or take a second.
      expect(typeof grants.exp).toBe("number");
      const inSeconds = grants.exp! - Math.floor(Date.now() / 1000);
      expect(inSeconds).toBeGreaterThanOrEqual(3599);
      expect(inSeconds).toBeLessThanOrEqual(3600);
    },
  );

  it("refuses a zone the caller is not in right now", async () => {
    const { env } = liveEnv();
    await expect(
      issueCallToken({ env, claims: CLAIMS, zoneId: "acme_room", playerZone: atZone("meeting_a") }),
    ).rejects.toBeInstanceOf(CallForbiddenError);
  });

  it("refuses the open plan even when the caller is there", async () => {
    const { env } = liveEnv();
    await expect(
      issueCallToken({ env, claims: CLAIMS, zoneId: "library", playerZone: atZone("library") }),
    ).rejects.toBeInstanceOf(CallForbiddenError);
  });

  it("refuses the kitchen even when the caller is there", async () => {
    const { env } = liveEnv();
    await expect(
      issueCallToken({ env, claims: CLAIMS, zoneId: "cafe", playerZone: atZone("cafe") }),
    ).rejects.toBeInstanceOf(CallForbiddenError);
  });

  it("refuses an unknown zone", async () => {
    const { env } = liveEnv();
    await expect(
      issueCallToken({ env, claims: CLAIMS, zoneId: "nope", playerZone: atZone("nope") }),
    ).rejects.toBeInstanceOf(CallForbiddenError);
  });

  it("refuses a caller who is not connected to the office", async () => {
    const { env } = liveEnv();
    await expect(
      issueCallToken({ env, claims: CLAIMS, zoneId: "acme_room", playerZone: atZone(null) }),
    ).rejects.toBeInstanceOf(CallForbiddenError);
  });

  it("is off without LiveKit keys", async () => {
    await expect(
      issueCallToken({
        env: loadEnv({}),
        claims: CLAIMS,
        zoneId: "acme_room",
        playerZone: atZone("acme_room"),
      }),
    ).rejects.toBeInstanceOf(CallsOffError);
  });

  it("carries the server-issued call session id in the token metadata", async () => {
    const { env, apiKey, apiSecret } = liveEnv();
    const result = await issueCallToken({
      env,
      claims: CLAIMS,
      zoneId: "acme_room",
      playerZone: atZone("acme_room"),
      sessionIdFor: (workspaceId, zoneId) => {
        expect([workspaceId, zoneId]).toEqual([CLAIMS.workspaceId, "acme_room"]);
        return "11111111-1111-4111-8111-111111111111";
      },
    });
    const grants = await new TokenVerifier(apiKey, apiSecret).verify(result.token);
    expect(grants.metadata).toBe("11111111-1111-4111-8111-111111111111");
    // V2-3B.2: the session id is also surfaced explicitly in the response.
    expect(result.sessionId).toBe("11111111-1111-4111-8111-111111111111");
  });
});

describe("liveCallSessionId", () => {
  it("shares one session per zone from the live room and rotates on close/rotate", () => {
    const registry = new CallSessionRegistry(() => undefined);
    const stub = {
      sessionIdForZone: (zoneId: string) => registry.ensure(zoneId).id,
      callSession: (zoneId: string) => registry.current(zoneId),
      callTranscript: () => "",
      callSessionForKey: (zoneId: string, sessionId: string) =>
        registry.lookupWithTranscript(zoneId, sessionId),
      closeCallSession: (zoneId: string, sessionId: string) =>
        registry.close(zoneId, sessionId),
    } as unknown as OfficeRoom;
    registerRoom(WORKSPACE_ID, stub);
    try {
      const first = liveCallSessionId(WORKSPACE_ID, "acme_room");
      // A second participant in the same zone receives the same id.
      expect(liveCallSessionId(WORKSPACE_ID, "acme_room")).toBe(first);
      // A simultaneous room elsewhere is a different session.
      expect(liveCallSessionId(WORKSPACE_ID, "meeting_a")).not.toBe(first);
      // After the meeting saved (close), the next id differs even though
      // the zone and words may be identical.
      expect(registry.close("acme_room", first)).toBe(true);
      expect(liveCallSessionId(WORKSPACE_ID, "acme_room")).not.toBe(first);
    } finally {
      unregisterRoom(WORKSPACE_ID, stub);
    }
  });

  it("mints an ephemeral id when no capable room is registered", () => {
    const a = liveCallSessionId(WORKSPACE_ID, "acme_room");
    const b = liveCallSessionId(WORKSPACE_ID, "acme_room");
    expect(a.length).toBeGreaterThan(0);
    expect(b).not.toBe(a);
  });
});
