import { describe, expect, it } from "vitest";
import {
  abilitiesFor,
  canCallPerson,
  canChangeEveryday,
  canChangeImportant,
  canEnterRoom,
  canRunOffice,
  canSeeClient,
  demoEmail,
  demoKeyOf,
  inDemoCopy,
  type ClientAccess,
} from "./index";

const open: ClientAccess = { isPrivate: false, mine: null };
const privateOff: ClientAccess = { isPrivate: true, mine: null };
const privateOn: ClientAccess = { isPrivate: true, mine: "team" };
const leading: ClientAccess = { isPrivate: false, mine: "lead" };
const onTeam: ClientAccess = { isPrivate: false, mine: "team" };

describe("access rules (PRODUCT.md, Q44–Q48)", () => {
  it("admins see every client, members all but private ones they are off, guests none", () => {
    expect([open, privateOff, privateOn].map((c) => canSeeClient("admin", c))).toEqual([true, true, true]);
    expect([open, privateOff, privateOn].map((c) => canSeeClient("member", c))).toEqual([true, false, true]);
    expect([open, privateOff, privateOn].map((c) => canSeeClient("guest", c))).toEqual([false, false, false]);
  });

  it("important changes need the Lead or an admin", () => {
    expect(canChangeImportant("admin", open)).toBe(true);
    expect(canChangeImportant("member", leading)).toBe(true);
    expect(canChangeImportant("member", onTeam)).toBe(false);
    expect(canChangeImportant("guest", leading)).toBe(false);
  });

  it("everyday changes need someone on the team; guests never approve", () => {
    expect(canChangeEveryday("member", onTeam)).toBe(true);
    expect(canChangeEveryday("member", leading)).toBe(true);
    expect(canChangeEveryday("member", open)).toBe(false);
    expect(canChangeEveryday("guest", onTeam)).toBe(false);
  });

  it("only admins run the office", () => {
    expect(canRunOffice("admin")).toBe(true);
    expect(canRunOffice("member")).toBe(false);
    expect(canRunOffice("guest")).toBe(false);
  });

  it("guests enter and call only inside rooms they are invited to", () => {
    const guest = { role: "guest", guestRooms: ["acme_room"], closedRooms: [] } as const;
    const member = { role: "member", guestRooms: [], closedRooms: ["globex_room"] } as const;
    expect(canEnterRoom(guest, "acme_room")).toBe(true);
    expect(canEnterRoom(guest, "boardroom")).toBe(false);
    expect(canEnterRoom(member, "boardroom")).toBe(true);
    expect(canEnterRoom(member, "globex_room")).toBe(false); // a private client's room (Q48)
    expect(canEnterRoom({ role: "admin", guestRooms: [], closedRooms: [] }, "globex_room")).toBe(true);
    expect(canCallPerson(guest, "acme_room")).toBe(true);
    expect(canCallPerson(guest, null)).toBe(false);
    expect(canCallPerson(member, null)).toBe(true);
  });

  it("lists what you can do with a client", () => {
    expect(abilitiesFor("guest", open)).toEqual([]);
    expect(abilitiesFor("member", open)).toHaveLength(1);
    expect(abilitiesFor("member", onTeam)).toHaveLength(2);
    expect(abilitiesFor("member", leading)).toHaveLength(3);
  });
});

describe("the demo's ready-made people", () => {
  it("are known by their address, in the seeded office and in any copy; nobody else is", () => {
    expect([demoEmail("lead"), demoEmail("lead", "8e038cca-9b2d")]).toEqual(["lead@demo.commonplace.test", "lead.8e038cca-9b2d@demo.commonplace.test"]);
    expect([demoKeyOf(demoEmail("lead")), demoKeyOf(demoEmail("guest", "8e038cca-9b2d"))]).toEqual(["lead", "guest"]);
    expect(["lead@acme.example", "boss@demo.commonplace.test", "lead", "", null, undefined].map(demoKeyOf)).toEqual([null, null, null, null, null, null]);
    expect([demoEmail("lead", "8e038cca-9b2d"), demoEmail("lead"), "lead.grant@acme.example", null].map(inDemoCopy)).toEqual([true, false, false, false]);
  });
});
