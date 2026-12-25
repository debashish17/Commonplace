import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CLIENT_MESSAGE, CLOSE_REMOVED, PROTOCOL_VERSION, SERVER_MESSAGE, floorOf, type ChatMessage, type LayoutId, type Seat } from "@office/shared";
import type { AccessConfig, Identity } from "../access/identity.js";
import { roomCallId } from "../calls/callBook.js";
import { memoryChat, type ChatStore } from "../chat/store.js";
import { MeetingQueue } from "../meetings/queue.js";
import type { Recording } from "../meetings/recorder.js";
import { OfficeRoom } from "./office.room.js";
import { boot, serverRoom, settle, shutdown, waitFor, type TestRoom } from "./testRoom.js";

/**
 * Two offices in one server: the team's, and the copy a visitor of the demo is in. Which one
 * somebody gets follows from who they are; nothing a browser says changes that.
 */
const [MAYA, THEO, VISITOR] = ["1", "2", "3"].map((n) => `${n.repeat(8)}-1111-4111-8111-111111111111`);
const people = new Map<string, Omit<Identity, "userId">>();
const access: AccessConfig = { verify: async (t) => ({ userId: t }), person: async (id) => people.get(id) ?? null, allowNameJoin: false };
const person = (office: string, name: string, role: Identity["role"] = "admin") => ({ office, name, role, guestRooms: [], closedRooms: [] });

beforeEach(() => {
  people.clear();
  people.set(MAYA, person("team", "Maya"));
  people.set(THEO, person("team", "Theo", "member"));
  people.set(VISITOR, person("copy", "Maya"));
});
afterEach(shutdown);

type Server = Awaited<ReturnType<typeof boot>>;
const options = (id: string, more: Record<string, unknown> = {}) => ({ protocol: PROTOCOL_VERSION, accessToken: id, ...more });
async function enter(server: Server, id: string, more: Record<string, unknown> = {}): Promise<TestRoom> {
  const room = await server.sdk.joinOrCreate("office", options(id, more));
  await room.waitForInitialState();
  return room;
}
const names = (server: Server, room: TestRoom) => [...serverRoom(server, room).state.players.values()].map((p) => p.name).sort();

describe("two offices in one server", () => {
  it("are two rooms, each with its own people, also when the browser names another office", async () => {
    const server = await boot({}, access);
    const maya = await enter(server, MAYA);
    const visitor = await enter(server, VISITOR, { office: "team" }); // what the page says about it is dropped
    const theo = await enter(server, THEO, { office: "copy" });
    expect([theo.roomId === maya.roomId, visitor.roomId === maya.roomId]).toEqual([true, false]);
    expect([names(server, maya), names(server, visitor)]).toEqual([["Maya", "Theo"], ["Maya"]]);
    expect([serverRoom(server, maya).office, serverRoom(server, visitor).office]).toEqual(["team", "copy"]);
  });

  it("cannot be asked for by a room's id, joined without being somebody, or opened at will", async () => {
    const server = await boot({}, access);
    const maya = await enter(server, MAYA);
    for (const attempt of [
      () => server.sdk.joinById(maya.roomId, options(VISITOR)),
      () => server.sdk.create("office", options(VISITOR)),
      () => server.sdk.join("office", options(VISITOR)),
      () => server.sdk.joinOrCreate("office", options("99999999-1111-4111-8111-111111111111")),
      () => server.sdk.joinOrCreate("office", { protocol: PROTOCOL_VERSION, displayName: "Maya", userId: MAYA }),
    ]) expect(await attempt().then(() => "in", () => "refused")).toBe("refused");
    expect(names(server, maya)).toEqual(["Maya"]);
  });

  it("stand in layouts of their own at the same time", async () => {
    const server = await boot({}, access);
    const [maya, visitor] = [await enter(server, MAYA), await enter(server, VISITOR)];
    maya.send(CLIENT_MESSAGE.officeSet, { layout: "focus" });
    await waitFor(() => serverRoom(server, maya).state.layout === "focus", "the team's new layout");
    expect(serverRoom(server, visitor).state.layout).toBe("clusters");
    // A chair only the one layout has seats somebody there, and nobody in the other.
    const chairOnlyIn = (layout: LayoutId, not: LayoutId) => floorOf(layout).seats.find((s) => !floorOf(not).seat(s.id))!;
    const chairs = { focus: chairOnlyIn("focus", "clusters"), clusters: chairOnlyIn("clusters", "focus") };
    const sitOn = async (room: TestRoom, chair: Seat) => {
      const me = serverRoom(server, room).state.players.get(room.sessionId)!;
      Object.assign(me, { x: chair.out.x, z: chair.out.z });
      room.send(CLIENT_MESSAGE.sit, { seatId: chair.id });
      await settle();
      return me.seat;
    };
    expect([await sitOn(maya, chairs.focus), await sitOn(visitor, chairs.focus)]).toEqual([chairs.focus.id, ""]);
    expect(await sitOn(visitor, chairs.clusters)).toBe(chairs.clusters.id);
  });

  it("hear nothing of each other: chat, saved notes, changed records, lost access", async () => {
    const chats = new Map<string, ChatStore>();
    const chat = (office: string) => chats.get(office) ?? chats.set(office, memoryChat()).get(office)!;
    const written: Recording[] = [];
    const meetings = new MeetingQueue(async (rec) => { written.push(rec); return { id: rec.id, clients: [], topics: 1, unplaced: 0, proposals: 0, by: "fixture" }; });
    const server = await boot({ chat, meetings }, access);
    const rooms = { team: await enter(server, MAYA), copy: await enter(server, VISITOR) };
    const heard = { team: [] as string[], copy: [] as string[] };
    for (const [office, room] of Object.entries(rooms) as ["team" | "copy", TestRoom][]) {
      room.onMessage(SERVER_MESSAGE.chat, (m: ChatMessage) => heard[office].push(m.text));
      room.onMessage(SERVER_MESSAGE.meetingSaved, () => heard[office].push("notes"));
      room.onMessage(SERVER_MESSAGE.recordsChanged, () => heard[office].push("records"));
      room.onLeave((code: number) => heard[office].push(`closed ${code}`));
    }
    rooms.team.send(CLIENT_MESSAGE.chatSend, { channel: "office", text: "team only" });
    await waitFor(() => heard.team.length === 1, "the message");
    // The same room, by the same name, in both: each has a meeting of its own.
    for (const [office, room] of Object.entries(rooms)) {
      room.send(CLIENT_MESSAGE.roomJoin, { zoneId: "acme_room" });
      await waitFor(() => serverRoom(server, room).state.calls.size === 1, "a call");
      room.send(CLIENT_MESSAGE.transcriptLine, { callId: roomCallId("acme_room"), text: `Said in the ${office}'s office.` });
    }
    await settle();
    rooms.team.send(CLIENT_MESSAGE.callLeave, {});
    await waitFor(() => heard.team.includes("notes"), "the notes");
    expect(written.map((rec) => [rec.office, rec.lines.map((l) => l.text)])).toEqual([["team", ["Said in the team's office."]]]);
    OfficeRoom.recordsChanged("copy");
    await waitFor(() => heard.copy.length === 1, "the reload");
    people.set(VISITOR, person("elsewhere", "Maya")); // an account that belongs to another office now does not stay in this one
    OfficeRoom.accessChanged();
    await waitFor(() => heard.copy.length === 2, "the goodbye");
    await settle();
    expect(heard.copy).toEqual(["records", `closed ${CLOSE_REMOVED}`]);
    expect(heard.team.filter((h) => h !== "records")).toEqual(["team only", "notes"]);
  });
});
