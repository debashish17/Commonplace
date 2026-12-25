import { describe, expect, it } from "vitest";
import {
  ROOM_ZONES,
  callKindFor,
  canSetPrivacy,
  defaultPrivacy,
  isRoomZone,
  presenceOf,
  ringDecision,
} from "./calls.js";
import { OFFICE_CHANNEL, canUseChannel, dmChannel, dmPeer, roomChannel } from "./chat.js";

describe("call rules", () => {
  it("rings only people who are available (Q47)", () => {
    expect(ringDecision("available")).toBe("ring");
    expect(ringDecision("busy")).toBe("request");
    expect(ringDecision("in_call")).toBe("request");
    expect(ringDecision("in_meeting")).toBe("request");
    expect(ringDecision("dnd")).toBe("message_only");
  });

  it("shows a call or meeting over the chosen status", () => {
    expect(presenceOf("available", null)).toBe("available");
    expect(presenceOf("dnd", "call")).toBe("in_call");
    expect(presenceOf("busy", "meeting")).toBe("in_meeting");
  });

  it("makes a meeting of a third person or a room (Q7)", () => {
    expect(callKindFor(null, 2)).toBe("call");
    expect(callKindFor(null, 3)).toBe("meeting");
    expect(callKindFor("meeting_a", 1)).toBe("meeting");
  });

  it("starts client and project rooms as business, everything else personal (Q7a)", () => {
    expect(defaultPrivacy("acme_room")).toBe("business");
    expect(defaultPrivacy("project_room")).toBe("business");
    expect(defaultPrivacy("meeting_a")).toBe("personal");
    expect(defaultPrivacy(null)).toBe("personal");
  });

  it("lets anyone go personal but only the starter go business", () => {
    expect(canSetPrivacy(false, "personal")).toBe(true);
    expect(canSetPrivacy(false, "business")).toBe(false);
    expect(canSetPrivacy(true, "business")).toBe(true);
  });

  it("knows which zones are rooms", () => {
    expect(ROOM_ZONES.length).toBeGreaterThan(3);
    expect(isRoomZone("acme_room")).toBe(true);
    expect(isRoomZone("tea_point")).toBe(false);
  });
});

const member = (userId: string, closedRooms: string[] = []) => ({ userId, role: "member" as const, guestRooms: [], closedRooms });

describe("chat channels", () => {
  it("names a DM the same from both sides and keeps it to those two", () => {
    expect(dmChannel("b", "a")).toBe(dmChannel("a", "b"));
    const dm = dmChannel("u_maya", "u_arjun");
    expect(canUseChannel(dm, member("u_maya"))).toBe(true);
    expect(canUseChannel(dm, member("u_sam"))).toBe(false);
    expect(dmPeer(dm, "u_maya")).toBe("u_arjun");
    expect(canUseChannel(dmChannel("u_a", "u_a"), member("u_a"))).toBe(false);
  });

  it("opens #office to the team and a room's channel to whoever may enter the room, nothing else", () => {
    expect(canUseChannel(OFFICE_CHANNEL, member("anyone"))).toBe(true);
    expect(canUseChannel(roomChannel("acme_room"), member("anyone"))).toBe(true);
    expect(canUseChannel(roomChannel("tea_point"), member("anyone"))).toBe(false);
    expect(canUseChannel("general", member("anyone"))).toBe(false);
    // Q48: a private client's room is closed to a member who may not see that client.
    expect(canUseChannel(roomChannel("acme_room"), member("anyone", ["acme_room"]))).toBe(false);
    // Q44: a guest has the rooms they are invited to, not the team's own channel.
    const guest = { userId: "u_g", role: "guest" as const, guestRooms: ["acme_room"], closedRooms: [] };
    expect(canUseChannel(roomChannel("acme_room"), guest)).toBe(true);
    expect(canUseChannel(roomChannel("boardroom"), guest)).toBe(false);
    expect(canUseChannel(OFFICE_CHANNEL, guest)).toBe(false);
  });
});
