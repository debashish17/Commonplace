import { describe, expect, it } from "vitest";
import { liveKitFromEnv, liveKitRoomName, mintCallToken } from "./livekit.js";

describe("livekit", () => {
  it("is off unless all three settings are present", () => {
    expect(liveKitFromEnv({})).toBeNull();
    expect(liveKitFromEnv({ LIVEKIT_URL: "wss://x", LIVEKIT_API_KEY: "k" })).toBeNull();
    expect(liveKitFromEnv({ LIVEKIT_URL: "wss://x", LIVEKIT_API_KEY: "k", LIVEKIT_API_SECRET: "s" })).toEqual({
      url: "wss://x",
      key: "k",
      secret: "s",
    });
  });

  it("grants one call's room to one identity", async () => {
    const env = { url: "wss://x", key: "test-key", secret: "test-secret-that-is-long-enough-123456" };
    const token = await mintCallToken(env, "abc", "session1", "Maya");
    const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) as {
      sub: string;
      name: string;
      video: { room: string; roomJoin: boolean };
    };
    expect(claims.sub).toBe("session1");
    expect(claims.name).toBe("Maya");
    expect(claims.video).toMatchObject({ room: liveKitRoomName("abc"), roomJoin: true });
  });
});
