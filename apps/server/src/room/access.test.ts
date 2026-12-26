import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CLIENT_MESSAGE, CLOSE_ELSEWHERE, CLOSE_REMOVED, PROTOCOL_VERSION, SERVER_MESSAGE, roomChannel, type ChatMessage, type RoomPass } from "@office/shared";
import { LOCAL_OFFICE, type AccessConfig, type Identity } from "../access/identity.js";
import { roomCallId } from "../calls/callBook.js";
import { memoryChat } from "../chat/store.js";
import type { MeetingResult } from "../meetings/pipeline.js";
import { MeetingQueue } from "../meetings/queue.js";
import type { Recording } from "../meetings/recorder.js";
import { OfficeRoom } from "./office.room.js";
import { boot, serverRoom, settle, shutdown, waitFor, type TestRoom } from "./testRoom.js";

/**
 * Who may be where, on real sockets (docs/rethink/REVIEW.md S2, S3, S9, S10, S14, R3, R4). People
 * sign in with a token, as in the app; here the token is their id and `people` is the database.
 */
const THEO = "11111111-1111-4111-8111-111111111111";
const PRIYA = "22222222-2222-4222-8222-222222222222";
const people = new Map<string, Omit<Identity, "userId">>();
const access: AccessConfig = { verify: async (t) => ({ userId: t }), person: async (id) => people.get(id) ?? null, allowNameJoin: false };

beforeEach(() => {
  people.clear();
  people.set(THEO, { office: LOCAL_OFFICE, name: "Theo", role: "member", guestRooms: [], closedRooms: [] });
  people.set(PRIYA, { office: LOCAL_OFFICE, name: "Priya", role: "member", guestRooms: [], closedRooms: [] });
});
afterEach(shutdown);

type Seen = { room: TestRoom; notices: string[]; chat: string[]; passes: RoomPass[]; unread: Record<string, number>[]; saved: unknown[]; reloads: number; closed: number[] };

async function enter(server: Awaited<ReturnType<typeof boot>>, id: string): Promise<Seen> {
  const room = await server.sdk.joinOrCreate("office", { protocol: PROTOCOL_VERSION, accessToken: id });
  await room.waitForInitialState();
  const seen: Seen = { room, notices: [], chat: [], passes: [], unread: [], saved: [], reloads: 0, closed: [] };
  room.onMessage(SERVER_MESSAGE.notice, (m: { text: string }) => seen.notices.push(m.text));
  room.onMessage(SERVER_MESSAGE.chat, (m: ChatMessage) => seen.chat.push(m.text));
  room.onMessage(SERVER_MESSAGE.pass, (m: RoomPass) => seen.passes.push(m));
  room.onMessage(SERVER_MESSAGE.chatUnread, (m: Record<string, number>) => seen.unread.push(m));
  room.onMessage(SERVER_MESSAGE.meetingSaved, (m: unknown) => seen.saved.push(m));
  room.onMessage(SERVER_MESSAGE.recordsChanged, () => { seen.reloads += 1; });
  room.onLeave((code: number) => seen.closed.push(code));
  room.send(CLIENT_MESSAGE.requestsGet, {});
  return seen;
}

const callOf = (server: Awaited<ReturnType<typeof boot>>, who: Seen) => serverRoom(server, who.room).state.calls.get(roomCallId("acme_room"));

/** The first in opens the door, the second walks in. */
async function meet(server: Awaited<ReturnType<typeof boot>>, first: Seen, second: Seen): Promise<void> {
  first.room.send(CLIENT_MESSAGE.roomJoin, { zoneId: "acme_room" });
  first.room.send(CLIENT_MESSAGE.roomAccessSet, { zoneId: "acme_room", access: "open" });
  await waitFor(() => serverRoom(server, first.room).state.access.get("acme_room") === "open", "an open door");
  second.room.send(CLIENT_MESSAGE.roomJoin, { zoneId: "acme_room" });
  await waitFor(() => callOf(server, first)?.members.length === 2, "both in the call");
}

describe("coming in", () => {
  it("shows people as they chose to look from the first moment, not as somebody else first", async () => {
    const look = JSON.stringify({ body: "kate", top: "#b0533f", bottom: null, shoes: null, hair: null, accessory: "glasses" });
    people.get(PRIYA)!.look = look;
    const server = await boot({}, access);
    const priya = await enter(server, PRIYA);
    expect(serverRoom(server, priya.room).state.players.get(priya.room.sessionId)!.look).toBe(look);
  });
});

describe("who may be where (REVIEW.md)", () => {
  it("S2, S3: the room of a private client you may not see is closed: its call and its chat", async () => {
    people.get(PRIYA)!.closedRooms = ["acme_room"];
    const server = await boot({}, access);
    const theo = await enter(server, THEO);
    const priya = await enter(server, PRIYA);
    await waitFor(() => priya.passes.length === 1, "her pass");
    expect(priya.passes[0]).toEqual({ role: "member", guestRooms: [], closedRooms: ["acme_room"] });
    theo.room.send(CLIENT_MESSAGE.roomJoin, { zoneId: "acme_room" });
    await waitFor(() => callOf(server, theo)?.members.length === 1, "Theo's call");
    priya.room.send(CLIENT_MESSAGE.roomJoin, { zoneId: "acme_room" });
    await waitFor(() => priya.notices.length > 0, "a refusal");
    expect(priya.notices[0]).toMatch(/private client/);
    expect(callOf(server, theo)!.members.length).toBe(1);
    theo.room.send(CLIENT_MESSAGE.chatSend, { channel: roomChannel("acme_room"), text: "they may cancel" });
    await waitFor(() => theo.chat.length === 1, "his message");
    await settle();
    expect(priya.chat).toEqual([]);
  });

  it("S9: losing a room takes you out of its call at once, and a new role counts", async () => {
    const server = await boot({}, access);
    const theo = await enter(server, THEO);
    const priya = await enter(server, PRIYA);
    await meet(server, theo, priya);
    people.get(PRIYA)!.closedRooms = ["acme_room"];
    OfficeRoom.accessChanged();
    await waitFor(() => callOf(server, theo)?.members.length === 1, "Priya out of the call");
    await waitFor(() => priya.passes.at(-1)?.closedRooms.length === 1, "her new pass");
    expect(priya.notices.at(-1)).toMatch(/no longer have access/);
    expect(theo.passes).toHaveLength(1); // nothing changed for him
    people.set(PRIYA, { office: LOCAL_OFFICE, name: "Priya S", role: "guest", guestRooms: [], closedRooms: [] });
    OfficeRoom.accessChanged();
    const me = serverRoom(server, priya.room).state.players.get(priya.room.sessionId)!;
    await waitFor(() => me.role === "guest" && me.name === "Priya S", "her new role and name");
  });

  it("calls a room after the client it belongs to, and says so to those who are here when that changes", async () => {
    people.get(THEO)!.roomNames = { acme_room: "Acme room" };
    const server = await boot({}, access);
    const theo = await enter(server, THEO);
    await waitFor(() => theo.passes.length === 1, "his pass");
    expect(theo.passes[0].roomNames).toEqual({ acme_room: "Acme room" });
    people.get(THEO)!.roomNames = { focus_1: "Acme room" };
    OfficeRoom.accessChanged();
    await waitFor(() => theo.passes.length === 2, "his new pass");
    expect(theo.passes[1].roomNames).toEqual({ focus_1: "Acme room" });
  });

  it("keeps one of each person: a second tab takes over, and the first is told why and kept nowhere", async () => {
    const server = await boot({}, access);
    const first = await enter(server, THEO);
    const room = serverRoom(server, first.room);
    const second = await enter(server, THEO);
    await waitFor(() => first.closed.length === 1, "the first tab closed");
    expect(first.closed[0]).toBe(CLOSE_ELSEWHERE);
    await waitFor(() => room.state.players.size === 1, "one Theo", 2000);
    expect(room.state.players.has(second.room.sessionId)).toBe(true);
    expect(second.closed).toEqual([]);
  });

  it("S10: someone an admin removed is shown out at once, with no way back", async () => {
    const server = await boot({}, access);
    const theo = await enter(server, THEO);
    const priya = await enter(server, PRIYA);
    const room = serverRoom(server, theo.room);
    people.delete(PRIYA);
    OfficeRoom.accessChanged();
    await waitFor(() => priya.closed.length === 1, "Priya's connection closed");
    expect(priya.closed[0]).toBe(CLOSE_REMOVED);
    await waitFor(() => room.state.players.size === 1, "her avatar gone", 2000);
    await expect(server.sdk.joinOrCreate("office", { protocol: PROTOCOL_VERSION, accessToken: PRIYA })).rejects.toThrow(/not a member/);
  });

  it("tells everyone who works with records when Ada changed them, and no guest", async () => {
    people.get(PRIYA)!.role = "guest";
    const server = await boot({}, access);
    const theo = await enter(server, THEO);
    const priya = await enter(server, PRIYA);
    OfficeRoom.recordsChanged(LOCAL_OFFICE);
    await waitFor(() => theo.reloads === 1, "Theo's records to reload");
    await settle();
    expect(priya.reloads).toBe(0);
  });

  it("tells the team that a meeting's notes are ready, and no guest who was there: they are not theirs to read", async () => {
    Object.assign(people.get(PRIYA)!, { role: "guest", guestRooms: ["acme_room"] });
    const result: MeetingResult = { id: "m1", clients: [], topics: 1, unplaced: 0, proposals: 0, by: "fixture" };
    const server = await boot({ meetings: new MeetingQueue(async () => result) }, access);
    const theo = await enter(server, THEO);
    const priya = await enter(server, PRIYA);
    await meet(server, theo, priya);
    theo.room.send(CLIENT_MESSAGE.transcriptLine, { callId: roomCallId("acme_room"), text: "The checkout redirect is done." });
    await settle();
    for (const p of [theo, priya]) p.room.send(CLIENT_MESSAGE.callLeave, {});
    await waitFor(() => theo.saved.length === 1, "Theo to hear");
    await settle();
    expect(priya.saved).toEqual([]);
  });

  it("S14: a flood of messages is cut off, and the sender is told", async () => {
    const server = await boot({}, access);
    const theo = await enter(server, THEO);
    const priya = await enter(server, PRIYA);
    for (let i = 0; i < 40; i += 1) theo.room.send(CLIENT_MESSAGE.chatSend, { channel: "office", text: `m${i}` });
    await waitFor(() => theo.notices.length >= 30, "refusals");
    await settle();
    expect(priya.chat).toHaveLength(10);
    expect(theo.notices[0]).toMatch(/Slow down/);
  });
});

describe("what people say is kept (REVIEW.md R3, R4)", () => {
  it("R4: chat outlives an empty office, and waits for those who were away", async () => {
    const kept = memoryChat();
    const server = await boot({ chat: () => kept }, access);
    const theo = await enter(server, THEO);
    theo.room.send(CLIENT_MESSAGE.chatSend, { channel: "office", text: "the review moved to 3" });
    await waitFor(() => theo.chat.length === 1, "his message");
    await theo.room.leave(true);
    await settle(300); // the last person left: the office closes
    const priya = await enter(server, PRIYA);
    await waitFor(() => priya.unread.length === 1, "unread");
    expect(priya.unread[0]).toEqual({ office: 1 });
  });

  it("keeps what somebody said just before they left, in the notes and in the others' captions", async () => {
    const done: Recording[] = [];
    const queue = new MeetingQueue(async (rec) => { done.push(rec); return { id: "m1", clients: [], topics: 1, unplaced: 0, proposals: 0, by: "fixture" }; });
    const server = await boot({ meetings: queue }, access);
    OfficeRoom.lastWordsMs = 600;
    const theo = await enter(server, THEO);
    const priya = await enter(server, PRIYA);
    await meet(server, theo, priya);
    const say = (p: typeof theo, text: string) => p.room.send(CLIENT_MESSAGE.transcriptLine, { callId: roomCallId("acme_room"), text });
    say(theo, "Shall we stop here?");
    await settle();
    priya.room.send(CLIENT_MESSAGE.callLeave, {});
    await waitFor(() => callOf(server, theo)?.members.length === 1, "Priya to be out");
    say(priya, "I will send the plan by Friday.");
    await settle();
    theo.room.send(CLIENT_MESSAGE.callLeave, {});
    await settle();
    say(theo, "Thanks, bye.");
    await waitFor(() => done.length === 1, "the notes");
    expect(done[0].lines.map((l) => l.text)).toEqual(["Shall we stop here?", "I will send the plan by Friday.", "Thanks, bye."]);
    say(theo, "Talking to myself.");
    await settle();
    expect(done).toHaveLength(1);
  });

  it("R3: when everyone leaves, the meeting goes to the queue, and those still here hear when its notes are ready", async () => {
    const done: Recording[] = [];
    const result: MeetingResult = { id: "m1", clients: [], topics: 1, unplaced: 0, proposals: 0, by: "fixture" };
    const queue = new MeetingQueue(async (rec) => { done.push(rec); return result; });
    const server = await boot({ meetings: queue }, access);
    const theo = await enter(server, THEO);
    const priya = await enter(server, PRIYA);
    await meet(server, theo, priya);
    theo.room.send(CLIENT_MESSAGE.transcriptLine, { callId: roomCallId("acme_room"), text: "The checkout redirect is done." });
    await settle();
    for (const p of [theo, priya]) p.room.send(CLIENT_MESSAGE.callLeave, {});
    await waitFor(() => theo.saved.length === 1 && priya.saved.length === 1, "both told");
    expect(done).toHaveLength(1);
    expect([...done[0].attendees].sort()).toEqual([THEO, PRIYA]);
    expect(queue.listeners.size).toBe(1);
    // Everyone closes their browser in the middle of the next one: it is processed all the same.
    theo.room.send(CLIENT_MESSAGE.roomJoin, { zoneId: "acme_room" });
    await waitFor(() => callOf(server, theo)?.members.length === 1, "a second call");
    theo.room.send(CLIENT_MESSAGE.transcriptLine, { callId: roomCallId("acme_room"), text: "Note to self: chase the provider." });
    await settle();
    await priya.room.leave(true);
    await theo.room.leave(true);
    await waitFor(() => done.length === 2, "the second meeting");
    expect(done[1].id).not.toBe(done[0].id);
    await waitFor(() => queue.listeners.size === 0, "the closed office to stop listening");
  });
});
