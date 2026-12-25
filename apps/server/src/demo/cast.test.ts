import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CLIENT_MESSAGE, PROTOCOL_VERSION, SERVER_MESSAGE, dmChannel, scriptedId, zoneAt, type CallRing, type CallToken, type ChatMessage, type DemoKey, type Said } from "@office/shared";
import type { AccessConfig, Identity } from "../access/identity.js";
import { roomCallId } from "../calls/callBook.js";
import { MeetingQueue } from "../meetings/queue.js";
import type { Recording } from "../meetings/recorder.js";
import { OfficeRoom, type OfficeServices } from "../room/office.room.js";
import { boot, serverRoom, settle, shutdown, waitFor, type TestRoom } from "../room/testRoom.js";
import { MEETING_ROOM } from "./cast.js";
import type { Copy } from "./copies.js";

/**
 * A visitor alone in their demo, on real sockets: Theo and Priya hold a meeting with them, give
 * way to whoever plays them, and never pretend. Everything takes a hundredth of its time.
 */
const ID: Record<DemoKey, string> = { admin: "11111111-1111-4111-8111-111111111111", lead: "22222222-2222-4222-8222-222222222222", member: "33333333-3333-4333-8333-333333333333", guest: "44444444-4444-4444-8444-444444444444" };
const NAME: Record<DemoKey, string> = { admin: "Maya Patel", lead: "Theo Grant", member: "Priya Shah", guest: "Sam Rivera" };
const [THEO, PRIYA] = [scriptedId("lead"), scriptedId("member")];
const TEAM = "99999999-1111-4111-8111-111111111111";
const OFFICE = "copy";
const CALL = roomCallId(MEETING_ROOM);

let people: Map<string, Omit<Identity, "userId">>;
let copy: Copy;
let met: boolean;
let log: string[];
let recorded: Recording[];
const access: AccessConfig = { verify: async (t) => ({ userId: t }), person: async (id) => people.get(id) ?? null, allowNameJoin: false };
const services = (): Partial<OfficeServices> => ({
  copies: {
    get: async (office) => (office === OFFICE ? copy : null),
    met: async () => met || recorded.length > 0,
    entered: async (office) => { log.push(`entered ${office}`); return new Date(Date.now() + 3_600_000); },
    left: async (office) => { log.push(`left ${office}`); },
  },
  meetings: new MeetingQueue(async (rec) => { recorded.push(rec); return { id: rec.id, clients: [], topics: 2, unplaced: 0, proposals: 4, by: "fixture" }; }),
});

beforeEach(() => {
  OfficeRoom.pace = 0.01;
  met = false;
  log = [];
  recorded = [];
  copy = { office: OFFICE, code: "a".repeat(16), startedAt: new Date("2026-12-25T10:00:00Z"), endsAt: new Date(Date.now() + 3_600_000), people: (Object.keys(ID) as DemoKey[]).map((key) => ({ id: ID[key], key, name: NAME[key] })) };
  people = new Map((Object.keys(ID) as DemoKey[]).map((key) => [ID[key], { office: OFFICE, demo: true, name: NAME[key], role: key === "admin" ? "admin" as const : key === "guest" ? "guest" as const : "member" as const, guestRooms: key === "guest" ? [MEETING_ROOM] : [], closedRooms: [], look: "" }]));
  people.set(TEAM, { office: "team", name: "Maya", role: "admin", guestRooms: [], closedRooms: [] });
});
afterEach(async () => {
  await shutdown();
  OfficeRoom.pace = 1;
});

type Server = Awaited<ReturnType<typeof boot>>;
type Seen = { room: TestRoom; rings: CallRing[]; said: Said[]; tokens: CallToken[]; chat: ChatMessage[] };
async function enter(server: Server, id: string, onScreen = true): Promise<Seen> {
  const room = await server.sdk.joinOrCreate("office", { protocol: PROTOCOL_VERSION, accessToken: id });
  await room.waitForInitialState();
  const seen: Seen = { room, rings: [], said: [], tokens: [], chat: [] };
  room.onMessage(SERVER_MESSAGE.ring, (m: CallRing) => seen.rings.push(m));
  room.onMessage(SERVER_MESSAGE.caption, (m: Said) => seen.said.push(m));
  room.onMessage(SERVER_MESSAGE.token, (m: CallToken) => seen.tokens.push(m));
  room.onMessage(SERVER_MESSAGE.chat, (m: ChatMessage) => seen.chat.push(m));
  if (onScreen) room.send(CLIENT_MESSAGE.onScreen, {});
  return seen;
}
const players = (server: Server, who: Seen) => serverRoom(server, who.room).state.players;
const member = (server: Server, who: Seen, id: string) => serverRoom(server, who.room).state.calls.get(CALL)?.members.includes(id) ?? false;
const both = (server: Server, who: Seen) => member(server, who, THEO) && member(server, who, PRIYA);
const zoneOf = (server: Server, who: Seen, id: string) => { const p = players(server, who).get(id)!; return zoneAt(p.x, p.z)?.id; };
const accept = (who: Seen) => who.room.send(CLIENT_MESSAGE.callAnswer, { callId: CALL, accept: true });

describe("a visitor alone in the demo", () => {
  it("is asked into a meeting, decides the last point in their own words, and its notes are Ada's to write", async () => {
    const server = await boot(services(), access);
    const maya = await enter(server, ID.admin, false);
    await waitFor(() => both(server, maya), "Theo and Priya in their room");
    expect([THEO, PRIYA].map((id) => [zoneOf(server, maya, id), players(server, maya).get(id)!.action])).toEqual([[MEETING_ROOM, "sit"], [MEETING_ROOM, "sit"]]);
    expect(log).toEqual([`entered ${OFFICE}`]);
    await settle();
    expect(maya.rings).toEqual([]); // the office is still loading
    maya.room.send(CLIENT_MESSAGE.onScreen, {});
    await waitFor(() => maya.rings.length === 1, "the ring");
    expect(maya.rings[0]).toMatchObject({ callId: CALL, fromName: "Theo Grant" });
    accept(maya);
    await waitFor(() => maya.tokens.length === 1, "the call");
    expect(maya.tokens[0]).toMatchObject({ quiet: true, token: null }); // nobody to hear: no microphone
    await waitFor(() => maya.said.some((l) => /Shall we\?$/.test(l.text)), "the question");
    expect(maya.said.map((l) => l.speaker)).toEqual(["Theo Grant", "Priya Shah", "Theo Grant", "Priya Shah", "Theo Grant", "Theo Grant"]);
    expect(maya.said.every((l) => l.from === THEO || l.from === PRIYA)).toBe(true);
    maya.room.send(CLIENT_MESSAGE.transcriptLine, { callId: CALL, text: "Yes, let's do that." });
    await waitFor(() => !member(server, maya, THEO) && !member(server, maya, PRIYA), "the end of the meeting");
    expect(maya.said.slice(6).map((l) => l.text)).toEqual(["Yes, let's do that.", "Noted, thank you.", expect.stringMatching(/Ada writes the notes/)]);
    expect(recorded).toEqual([]); // she is still in the call
    maya.room.send(CLIENT_MESSAGE.callLeave, {});
    await waitFor(() => maya.chat.length === 1, "Theo's word to the team");
    expect(recorded[0]).toMatchObject({ office: OFFICE, zoneId: MEETING_ROOM, attendees: new Set([ID.lead, ID.member, ID.admin]) });
    expect(recorded[0].lines).toHaveLength(9);
    expect(maya.chat[0]).toMatchObject({ channel: "office", fromName: "Theo Grant", text: expect.stringContaining("4 proposed changes") });
    await waitFor(() => [THEO, PRIYA].every((id) => players(server, maya).get(id)!.action === "type"), "both at their desks", 30_000);
    expect(new Set([THEO, PRIYA].map((id) => players(server, maya).get(id)!.seat)).size).toBe(2);
    await settle();
    expect(maya.rings).toHaveLength(1); // one meeting, not a loop
  }, 40_000);

  it("who says nothing is not decided for", async () => {
    const server = await boot(services(), access);
    const maya = await enter(server, ID.admin);
    await waitFor(() => maya.rings.length === 1, "the ring");
    accept(maya);
    await waitFor(() => maya.said.some((l) => /another day/.test(l.text)), "the way out");
  });

  it("may decline: they wait, their door is open, and they ring again when asked", async () => {
    const server = await boot(services(), access);
    const maya = await enter(server, ID.admin);
    await waitFor(() => maya.rings.length === 1, "the ring");
    maya.room.send(CLIENT_MESSAGE.callAnswer, { callId: CALL, accept: false });
    await settle();
    expect([both(server, maya), maya.rings.length, maya.said.length]).toEqual([true, 1, 0]);
    maya.room.send(CLIENT_MESSAGE.callStart, { to: THEO });
    await waitFor(() => maya.rings.length === 2, "Theo ringing back");
    maya.room.send(CLIENT_MESSAGE.callAnswer, { callId: CALL, accept: false });
    await settle();
    maya.room.send(CLIENT_MESSAGE.roomJoin, { zoneId: MEETING_ROOM });
    await waitFor(() => maya.said.length > 0, "the meeting");
  });

  it("who leaves in the middle ends it, with notes of what was said", async () => {
    const server = await boot(services(), access);
    const maya = await enter(server, ID.admin);
    await waitFor(() => maya.rings.length === 1, "the ring");
    accept(maya);
    await waitFor(() => maya.said.length === 2, "two lines");
    maya.room.send(CLIENT_MESSAGE.callLeave, {});
    await waitFor(() => recorded.length === 1, "the notes");
    expect(serverRoom(server, maya.room).state.calls.size).toBe(0);
  });

  it("is not asked twice: a copy whose meeting was held has them at their desks", async () => {
    met = true;
    const server = await boot(services(), access);
    const maya = await enter(server, ID.admin);
    await waitFor(() => [THEO, PRIYA].every((id) => players(server, maya).get(id)?.action === "type"), "both at work");
    await settle();
    expect([maya.rings.length, serverRoom(server, maya.room).state.calls.size]).toEqual([0, 0]);
  });

  it("gets sound when they ask for it, or when somebody real comes in", async () => {
    const server = await boot(services(), access);
    const maya = await enter(server, ID.admin);
    await waitFor(() => maya.rings.length === 1, "the ring");
    accept(maya);
    await waitFor(() => maya.tokens.length === 1, "the call");
    maya.room.send(CLIENT_MESSAGE.callMedia, { callId: CALL });
    await waitFor(() => maya.tokens.length === 2, "sound");
    expect(maya.tokens[1].quiet).toBeUndefined();
    await shutdown();

    recorded = [];
    const again = await boot(services(), access);
    const visitor = await enter(again, ID.admin);
    await waitFor(() => visitor.rings.length === 1, "the ring");
    accept(visitor);
    await waitFor(() => visitor.tokens.length === 1, "the call");
    const sam = await enter(again, ID.guest);
    sam.room.send(CLIENT_MESSAGE.roomJoin, { zoneId: MEETING_ROOM });
    await waitFor(() => sam.tokens.length === 1 && visitor.tokens.length === 2, "sound for both");
    expect([visitor.tokens[1].quiet, sam.tokens[0].quiet]).toEqual([undefined, undefined]);
  });

  it("gets an honest answer to a message, once", async () => {
    const server = await boot(services(), access);
    const maya = await enter(server, ID.admin);
    await waitFor(() => players(server, maya).has(THEO), "Theo");
    const channel = dmChannel(ID.admin, ID.lead);
    maya.room.send(CLIENT_MESSAGE.chatSend, { channel, text: "Hi Theo, how is Acme?" });
    await waitFor(() => maya.chat.length === 2, "his answer");
    expect(maya.chat[1]).toMatchObject({ channel, fromUserId: ID.lead, text: expect.stringContaining("scripted") });
    maya.room.send(CLIENT_MESSAGE.chatSend, { channel, text: "Oh." });
    await settle();
    expect(maya.chat).toHaveLength(3);
  });
});

describe("friends in the demo", () => {
  it("take the place of the colleague they play, who comes back when they leave", async () => {
    const server = await boot(services(), access);
    const maya = await enter(server, ID.admin, false);
    await waitFor(() => both(server, maya), "both colleagues");
    const theo = await enter(server, ID.lead);
    await waitFor(() => !players(server, maya).has(THEO), "the scripted Theo gone");
    await waitFor(() => serverRoom(server, maya.room).state.calls.size === 0, "no scripted meeting with a real Theo");
    expect(players(server, maya).has(PRIYA)).toBe(true);
    expect([...OfficeRoom.hereIn(OFFICE)].sort()).toEqual([ID.admin, ID.lead]);
    await theo.room.leave();
    await waitFor(() => both(server, maya), "both again", 8000);
    expect(maya.rings).toEqual([]);
  }, 20_000);

  it("leave no scripted Theo behind when he was removed from the office", async () => {
    const server = await boot(services(), access);
    const maya = await enter(server, ID.admin, false);
    await waitFor(() => both(server, maya), "both colleagues");
    copy.people = copy.people.filter((p) => p.key !== "lead");
    people.delete(ID.lead);
    OfficeRoom.accessChanged();
    await waitFor(() => !players(server, maya).has(THEO), "Theo gone");
    expect(players(server, maya).has(PRIYA)).toBe(true);
  });
});

describe("the demo's hours", () => {
  it("run from the first visitor to the last, and nobody scripted is in the team's own office", async () => {
    const server = await boot(services(), access);
    const maya = await enter(server, ID.admin);
    const boss = await enter(server, TEAM);
    await waitFor(() => players(server, maya).size === 3, "the copy's people");
    expect(players(server, boss).size).toBe(1);
    await maya.room.leave();
    await waitFor(() => log.length === 2, "the end");
    expect(log).toEqual([`entered ${OFFICE}`, `left ${OFFICE}`]);
  });
});
