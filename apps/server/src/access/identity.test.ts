import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION } from "@office/shared";
import { AccessDenied, identify, type AccessConfig } from "./identity.js";

const token = "header.payload.signature-long-enough";
const config = (over: Partial<AccessConfig> = {}): AccessConfig => ({
  verify: async (t) => {
    if (t !== token) throw new Error("bad");
    return { userId: "user-1" };
  },
  person: async (id) => (id === "user-1" ? { office: "office-1", name: "Sam Rivera", role: "guest", guestRooms: ["acme_room"] } : null),
  allowNameJoin: false,
  ...over,
});

describe("identify (M3 sign-in)", () => {
  it("reads who you are and your role from a verified token", async () => {
    await expect(identify({ protocol: PROTOCOL_VERSION, accessToken: token }, config())).resolves.toEqual({
      userId: "user-1", office: "office-1", name: "Sam Rivera", role: "guest", guestRooms: ["acme_room"],
    });
  });

  it("refuses bad tokens and people who are not in the office", async () => {
    await expect(identify({ protocol: PROTOCOL_VERSION, accessToken: "x".repeat(30) }, config())).rejects.toBeInstanceOf(AccessDenied);
    await expect(identify({ protocol: PROTOCOL_VERSION, accessToken: token }, config({ person: async () => null }))).rejects.toThrow(/not a member/);
    await expect(identify({ protocol: PROTOCOL_VERSION, accessToken: token }, { allowNameJoin: true })).rejects.toThrow(/not set up/);
  });

  it("allows development name joins only when switched on", async () => {
    const byName = { protocol: PROTOCOL_VERSION, displayName: "Maya", userId: "u_maya_test" };
    await expect(identify(byName, config())).rejects.toThrow(/sign in/);
    await expect(identify(byName, config({ allowNameJoin: true }))).resolves.toMatchObject({ name: "Maya", role: "member" });
  });
});
