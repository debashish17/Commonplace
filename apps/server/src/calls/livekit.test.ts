import { describe, expect, it } from "vitest";
import { CallMedia, liveKitFromEnv, mintCallToken } from "./livekit.js";

const env = { url: "wss://x", key: "test-key", secret: "test-secret-that-is-long-enough-123456" };
type Claims = { sub: string; name: string; nbf: number; exp: number; video: { room: string; roomJoin: boolean } };
const claimsOf = (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) as Claims;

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

  it("grants one media room to one identity, for a short time", async () => {
    const claims = claimsOf(await mintCallToken(env, "call-abc", "session1", "Maya"));
    expect(claims.sub).toBe("session1");
    expect(claims.name).toBe("Maya");
    expect(claims.video).toMatchObject({ room: "call-abc", roomJoin: true });
    expect(claims.exp - claims.nbf).toBeLessThanOrEqual(120);
  });
});

describe("the media of a call (REVIEW.md S8)", () => {
  const media = () => {
    const removed: string[] = [];
    let release: (() => void) | null = null;
    const service = {
      removeParticipant: (room: string, identity: string) => new Promise<void>((done) => {
        removed.push(`${room} ${identity}`);
        release = done;
      }),
    };
    return { calls: new CallMedia(env, service), removed, release: () => release?.() };
  };
  const roomOf = async (calls: CallMedia, callId: string, who: string) => claimsOf((await calls.grant(callId, who, who))!.token).video.room;

  it("shares one media room per call, and a new one when the meeting room is used again", async () => {
    const { calls } = media();
    const first = await roomOf(calls, "room:meeting", "maya");
    expect(await roomOf(calls, "room:meeting", "arjun")).toBe(first);
    calls.ended("room:meeting");
    expect(await roomOf(calls, "room:meeting", "maya")).not.toBe(first);
    expect(first).not.toContain("meeting");
  });

  it("lets go of someone who left before letting them back in", async () => {
    const { calls, removed, release } = media();
    const room = await roomOf(calls, "c1", "maya");
    calls.left("c1", "maya");
    expect(removed).toEqual([`${room} maya`]);
    let back = false;
    const again = calls.grant("c1", "maya", "Maya").then(() => { back = true; });
    await new Promise((r) => setTimeout(r, 20));
    expect(back).toBe(false);
    release();
    await again;
    expect(back).toBe(true);
  });

  it("does nothing when media is off", async () => {
    const calls = new CallMedia(null);
    expect(await calls.grant("c1", "maya", "Maya")).toBeNull();
    calls.left("c1", "maya");
    calls.ended("c1");
  });
});
