import { describe, expect, it } from "vitest";
import { CHAT_KEEP, SERVER_MESSAGE, dmChannel, type ChatMessage } from "@office/shared";
import { ChatDesk, type ChatPerson } from "./desk.js";
import { memoryChat, type ChatStore } from "./store.js";

const who = (id: string, over: Partial<ChatPerson> = {}): ChatPerson => ({ sessionId: `s_${id}`, userId: `u_${id}`, name: id, role: "member", guestRooms: [], closedRooms: [], ...over });

function office(people: ChatPerson[], store: ChatStore = memoryChat(), away: string[] = []) {
  const sent: { to: string; type: string; message: unknown }[] = [];
  const desk = new ChatDesk(store, {
    person: (id) => people.find((p) => p.sessionId === id) ?? null,
    people: () => people,
    known: async (id) => away.includes(id),
    send: (to, type, message) => sent.push({ to, type, message }),
  });
  const got = (id: string) => sent.filter((s) => s.to === `s_${id}` && s.type === SERVER_MESSAGE.chat).map((s) => (s.message as ChatMessage).text);
  return { desk, sent, got };
}

describe("ChatDesk", () => {
  it("keeps #office to the team and a room's chat to whoever may enter the room", async () => {
    const people = [who("theo"), who("priya", { closedRooms: ["acme_room"] }), who("sam", { role: "guest", guestRooms: ["acme_room"] })];
    const { desk, sent, got } = office(people);
    await desk.post("s_theo", "office", "team only");
    await desk.post("s_theo", "room:acme_room", "in the room");
    await desk.post("s_sam", "office", "a guest cannot post here");
    expect(got("theo")).toEqual(["team only", "in the room"]);
    expect(got("priya")).toEqual(["team only"]);
    expect(got("sam")).toEqual(["in the room"]);
    await desk.history("s_priya", "room:acme_room");
    expect(sent.filter((s) => s.type === SERVER_MESSAGE.chatHistory)).toHaveLength(0);
    await desk.history("s_sam", "room:acme_room");
    expect(sent.filter((s) => s.type === SERVER_MESSAGE.chatHistory)).toHaveLength(1);
  });

  it("keeps a DM to its two people, takes one for someone who is away, and refuses made-up people", async () => {
    const store = memoryChat();
    const { desk, got } = office([who("ann"), who("bob"), who("cy")], store, ["u_dee"]);
    await desk.post("s_ann", dmChannel("u_ann", "u_bob"), "hi");
    await desk.post("s_cy", dmChannel("u_ann", "u_bob"), "not mine");
    expect([got("ann"), got("bob"), got("cy")]).toEqual([["hi"], ["hi"], []]);
    await desk.post("s_ann", dmChannel("u_ann", "u_dee"), "for when you are back");
    await desk.post("s_ann", dmChannel("u_ann", "u_nobody"), "to nobody");
    expect(await store.unread("u_dee")).toMatchObject({ [dmChannel("u_ann", "u_dee")]: 1 });
    expect(await store.history(dmChannel("u_ann", "u_nobody"), "u_ann")).toHaveLength(0);
  });

  it("counts what was said while someone was away, until they read it", async () => {
    const store = memoryChat();
    const people = [who("ann")];
    const { desk, sent } = office(people, store);
    for (let i = 0; i < CHAT_KEEP + 5; i += 1) await store.add({ id: `m${i}`, channel: "office", fromUserId: "u_ann", fromName: "ann", text: `m${i}`, at: i + 1 });
    expect((await store.history("office", "u_ann"))[0].text).toBe("m5");
    people.push(who("bob"));
    await desk.unread("s_bob");
    expect(sent.at(-1)).toMatchObject({ to: "s_bob", type: SERVER_MESSAGE.chatUnread, message: { office: CHAT_KEEP } });
    await desk.seen("s_bob", "office");
    const before = sent.length;
    await desk.unread("s_bob");
    expect(sent).toHaveLength(before);
  });

  it("shows a message to nobody when it could not be kept, and tells the sender", async () => {
    const broken: ChatStore = { ...memoryChat(), add: () => Promise.reject(new Error("database down")) };
    const { desk, sent, got } = office([who("ann"), who("bob")], broken);
    await desk.post("s_ann", "office", "lost?");
    expect([got("ann"), got("bob")]).toEqual([[], []]);
    expect(sent).toEqual([{ to: "s_ann", type: SERVER_MESSAGE.notice, message: { text: "Your message was not sent. Try again." } }]);
  });
});
