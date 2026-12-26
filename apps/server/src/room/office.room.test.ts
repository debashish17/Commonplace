import { afterEach, describe, expect, it } from "vitest";
import { CHAT_MAX, CLIENT_MESSAGE, PROTOCOL_VERSION, SERVER_MESSAGE, SIT_FROM, SIT_REACH, WORLD, dmChannel, floorOf, officeLayout, onFeetIn, readLook, seats, walkToSeat, type CallToken, type ChatMessage, type Seat } from "@office/shared";
import { boot, join, serverRoom, shutdown, waitFor } from "./testRoom.js";

afterEach(shutdown);

describe("OfficeRoom", () => {
  it("puts two people in one room at the spawn, apart", async () => {
    const server = await boot();
    const a = await join(server, "Maya");
    const b = await join(server, "Arjun");
    expect(b.roomId).toBe(a.roomId);
    const players = serverRoom(server, a).state.players;
    const pa = players.get(a.sessionId)!;
    const pb = players.get(b.sessionId)!;
    expect(pa.name).toBe("Maya");
    expect(Math.hypot(pa.x - WORLD.spawn.x, pa.z - WORLD.spawn.z)).toBeLessThan(0.01);
    expect(Math.hypot(pa.x - pb.x, pa.z - pb.z)).toBeGreaterThan(0.5);
  });

  it("refuses another protocol version and bad join options", async () => {
    const server = await boot();
    await expect(
      server.sdk.joinOrCreate("office", { protocol: PROTOCOL_VERSION + 1, displayName: "Maya", userId: "u_maya_test" }),
    ).rejects.toThrow(/protocol_mismatch/);
    await expect(
      server.sdk.joinOrCreate("office", { protocol: PROTOCOL_VERSION, displayName: "", userId: "u_maya_test" }),
    ).rejects.toThrow(/invalid_message/);
  });

  it("moves a player on held keys and acknowledges the seq", async () => {
    const server = await boot();
    const a = await join(server, "Maya");
    const player = serverRoom(server, a).state.players.get(a.sessionId)!;
    const start = { x: player.x, z: player.z };
    for (let seq = 1; seq <= 10; seq += 1) {
      a.send(CLIENT_MESSAGE.moveIntent, { seq, dx: 0, dz: -1 });
    }
    await waitFor(() => player.lastSeq === 10, "lastSeq 10");
    a.send(CLIENT_MESSAGE.moveIntent, { seq: 11, dx: 0, dz: 0 });
    await waitFor(() => player.lastSeq === 11 && player.pose === "stand", "stop");
    expect(Math.hypot(player.x - start.x, player.z - start.z)).toBeGreaterThan(0.2);
  });

  it("walks to a clicked floor point and ignores malformed moves", async () => {
    const server = await boot();
    const a = await join(server, "Maya");
    const player = serverRoom(server, a).state.players.get(a.sessionId)!;
    a.send(CLIENT_MESSAGE.moveIntent, { seq: 1, dx: 5, dz: 0 });
    const target = { x: WORLD.spawn.x, z: WORLD.spawn.z - 2 };
    a.send(CLIENT_MESSAGE.moveTarget, { seq: 2, ...target });
    await waitFor(() => Math.hypot(player.x - target.x, player.z - target.z) < 0.2, "arrival");
    expect(player.lastSeq).toBe(2);
  });

  it("removes a player who leaves for good", async () => {
    const server = await boot();
    const a = await join(server, "Maya");
    const b = await join(server, "Arjun");
    const room = serverRoom(server, a);
    await b.leave(true);
    await waitFor(() => room.state.players.size === 1, "leave");
  });

  it("rings, connects and grants media access over the socket (no media server: null token)", async () => {
    const server = await boot();
    const a = await join(server, "Maya");
    const b = await join(server, "Arjun");
    const rings: { callId: string }[] = [];
    const tokens: CallToken[] = [];
    b.onMessage(SERVER_MESSAGE.ring, (m: { callId: string }) => rings.push(m));
    a.onMessage(SERVER_MESSAGE.token, (m: CallToken) => tokens.push(m));
    b.onMessage(SERVER_MESSAGE.token, (m: CallToken) => tokens.push(m));
    a.send(CLIENT_MESSAGE.callStart, { to: b.sessionId });
    await waitFor(() => rings.length === 1, "ring");
    b.send(CLIENT_MESSAGE.callAnswer, { callId: rings[0].callId, accept: true });
    const room = serverRoom(server, a);
    await waitFor(() => room.state.calls.get(rings[0].callId)?.members.length === 2, "call of two");
    await waitFor(() => tokens.length === 2, "tokens");
    expect(tokens.every((t) => t.token === null && t.url === null)).toBe(true);
    a.send(CLIENT_MESSAGE.callLeave, {});
    await waitFor(() => room.state.calls.size === 0, "call ended");
  });

  it("delivers #office to everyone and a DM only to its two people", async () => {
    const server = await boot();
    const a = await join(server, "Maya");
    const b = await join(server, "Arjun");
    const c = await join(server, "Priya");
    const got: Record<string, ChatMessage[]> = { a: [], b: [], c: [] };
    a.onMessage(SERVER_MESSAGE.chat, (m: ChatMessage) => got.a.push(m));
    b.onMessage(SERVER_MESSAGE.chat, (m: ChatMessage) => got.b.push(m));
    c.onMessage(SERVER_MESSAGE.chat, (m: ChatMessage) => got.c.push(m));
    a.send(CLIENT_MESSAGE.chatSend, { channel: "office", text: "morning all" });
    await waitFor(() => got.c.length === 1 && got.b.length === 1 && got.a.length === 1, "office message");
    a.send(CLIENT_MESSAGE.chatSend, { channel: dmChannel("u_maya_test", "u_arjun_test"), text: "quick call?" });
    await waitFor(() => got.b.length === 2 && got.a.length === 2, "dm");
    await new Promise((r) => setTimeout(r, 150));
    expect(got.c).toHaveLength(1);
    const history: { channel: string; messages: ChatMessage[] }[] = [];
    c.onMessage(SERVER_MESSAGE.chatHistory, (m: { channel: string; messages: ChatMessage[] }) => history.push(m));
    c.send(CLIENT_MESSAGE.chatHistory, { channel: "office" });
    await waitFor(() => history.length === 1, "history");
    expect(history[0].messages.map((m) => m.text)).toEqual(["morning all"]);
  });

  it("takes the longest message in a script of three bytes a letter, without cutting the writer off", async () => {
    const server = await boot();
    const a = await join(server, "Meera");
    const b = await join(server, "Arjun");
    const got: ChatMessage[] = [];
    b.onMessage(SERVER_MESSAGE.chat, (m: ChatMessage) => got.push(m));
    const text = "न".repeat(CHAT_MAX); // 6 KB: over the socket library's own 4 KB
    a.send(CLIENT_MESSAGE.chatSend, { channel: "office", text });
    await waitFor(() => got.length === 1, "the long message");
    expect(got[0].text).toBe(text);
    expect(a.connection.isOpen).toBe(true);
  });
});

describe("OfficeRoom: sitting, emotes and looks (M9)", () => {
  it("sits in a near free seat, types at a desk, and stands up when moving", async () => {
    const server = await boot();
    const a = await join(server, "Maya");
    const b = await join(server, "Arjun");
    const room = serverRoom(server, a);
    const pa = room.state.players.get(a.sessionId)!;
    const pb = room.state.players.get(b.sessionId)!;
    const seat = seats().find((s) => s.kind === "desk")!;
    a.send(CLIENT_MESSAGE.sit, { seatId: seat.id });
    await new Promise((r) => setTimeout(r, 150));
    expect(pa.seat).toBe(""); // too far from the spawn
    Object.assign(pa, { x: seat.out.x, z: seat.out.z });
    Object.assign(pb, { x: seat.out.x, z: seat.out.z });
    a.send(CLIENT_MESSAGE.sit, { seatId: seat.id });
    await waitFor(() => pa.seat === seat.id, "seated");
    expect({ action: pa.action, x: pa.x, z: pa.z, facing: pa.facing }).toEqual({ action: "type", x: seat.x, z: seat.z, facing: seat.facing });
    b.send(CLIENT_MESSAGE.sit, { seatId: seat.id });
    await new Promise((r) => setTimeout(r, 150));
    expect(pb.seat).toBe(""); // taken
    a.send(CLIENT_MESSAGE.moveIntent, { seq: 1, dx: 0, dz: 0 });
    await waitFor(() => pa.lastSeq === 1, "ack while seated");
    expect(pa.seat).toBe(seat.id); // a key release does not stand you up
    a.send(CLIENT_MESSAGE.moveIntent, { seq: 2, dx: 1, dz: 0 });
    await waitFor(() => pa.seat === "" && pa.action === "", "stood up");
    expect(Math.hypot(pa.x - seat.out.x, pa.z - seat.out.z)).toBeLessThan(0.5);
  });

  it("seats nobody through a wall, nor somebody who sits already", async () => {
    const server = await boot();
    const a = await join(server, "Maya");
    const pa = serverRoom(server, a).state.players.get(a.sessionId)!;
    // near enough as the crow flies, with a glass wall in between
    const { walk } = floorOf("clusters");
    let through: { x: number; z: number; seatId: string } | null = null;
    for (const seat of seats()) {
      for (let k = 0; k < 24 && !through; k += 1) {
        const p = { x: seat.x + Math.sin((k * Math.PI) / 12) * 1.5, z: seat.z + Math.cos((k * Math.PI) / 12) * 1.5 };
        if (walk.isWalkable(p.x, p.z) && walkToSeat(p, seat, walk) > 4) through = { ...p, seatId: seat.id };
      }
    }
    expect(through).not.toBeNull();
    const seat = seats().find((s) => s.id === through!.seatId)!;
    expect(Math.hypot(seat.x - through!.x, seat.z - through!.z)).toBeLessThan(SIT_REACH);
    Object.assign(pa, { x: through!.x, z: through!.z });
    a.send(CLIENT_MESSAGE.sit, { seatId: seat.id });
    await new Promise((r) => setTimeout(r, 150));
    expect(pa).toMatchObject({ seat: "", action: "" });

    // two places so near each other that somebody on their feet could take either
    const next = (s: Seat) => seats().find((o) => o !== s && Math.hypot(o.x - s.x, o.z - s.z) < 1 && walkToSeat(s, o, walk) < SIT_FROM);
    const one = seats().find(next)!, other = next(one)!;
    Object.assign(pa, { x: one.out.x, z: one.out.z });
    a.send(CLIENT_MESSAGE.sit, { seatId: one.id });
    await waitFor(() => pa.seat === one.id, "seated");
    a.send(CLIENT_MESSAGE.sit, { seatId: other.id });
    await new Promise((r) => setTimeout(r, 150));
    expect(pa.seat).toBe(one.id);
  });

  it("lets somebody who gets up walk only once they are on their feet", async () => {
    const server = await boot();
    const a = await join(server, "Maya");
    const pa = serverRoom(server, a).state.players.get(a.sessionId)!;
    const seat = seats().find((s) => s.kind === "desk")!;
    Object.assign(pa, { x: seat.out.x, z: seat.out.z });
    a.send(CLIENT_MESSAGE.sit, { seatId: seat.id });
    await waitFor(() => pa.seat === seat.id, "seated");
    await new Promise((r) => setTimeout(r, 2800));   // down in it by now
    a.send(CLIENT_MESSAGE.stand, {});
    await waitFor(() => pa.seat === "", "up");
    const up = Date.now(), at = { x: pa.x, z: pa.z }, needs = 1000 * onFeetIn(seat, seat.out, 2.8);
    expect(needs).toBeGreaterThan(500);
    a.send(CLIENT_MESSAGE.moveTarget, { seq: 1, x: WORLD.spawn.x, z: WORLD.spawn.z });
    await waitFor(() => pa.x !== at.x || pa.z !== at.z, "walking");
    expect(Date.now() - up).toBeGreaterThan(needs - 150);
    expect(Date.now() - up).toBeLessThan(needs + 1000);   // and the click has not been lost
  });

  it("plays emotes for their length, seated only those with a seated move", async () => {
    const server = await boot();
    const a = await join(server, "Maya");
    const pa = serverRoom(server, a).state.players.get(a.sessionId)!;
    a.send(CLIENT_MESSAGE.emote, { emote: "wave" });
    await waitFor(() => pa.emote === "wave", "wave");
    await waitFor(() => pa.emote === "", "wave ends", 4000);
    const chair = seats().find((s) => s.kind === "chair")!;
    Object.assign(pa, { x: chair.out.x, z: chair.out.z });
    a.send(CLIENT_MESSAGE.sit, { seatId: chair.id });
    await waitFor(() => pa.action === "sit", "sit");
    a.send(CLIENT_MESSAGE.emote, { emote: "shrug" });
    a.send(CLIENT_MESSAGE.emote, { emote: "nonsense" });
    await new Promise((r) => setTimeout(r, 150));
    expect(pa.emote).toBe("");
    a.send(CLIENT_MESSAGE.emote, { emote: "clap" });
    await waitFor(() => pa.emote === "clap", "seated clap");
  });

  it("shows a new look to everyone and refuses unknown bodies", async () => {
    const server = await boot();
    const a = await join(server, "Maya");
    const pa = serverRoom(server, a).state.players.get(a.sessionId)!;
    const look = { body: "megan", top: "#33475b", bottom: null, shoes: null, hair: "#b8473a", accessory: "glasses" };
    a.send(CLIENT_MESSAGE.lookSet, { look: { ...look, body: "nobody" } });
    a.send(CLIENT_MESSAGE.lookSet, { look: { ...look, top: "red" } });
    await new Promise((r) => setTimeout(r, 150));
    expect(pa.look).toBe("");
    a.send(CLIENT_MESSAGE.lookSet, { look });
    await waitFor(() => pa.look !== "", "look");
    expect(readLook(pa.look, "x")).toEqual(look);
  });
});

describe("OfficeRoom: layouts and themes (M10)", () => {
  it("lets only an admin change the layout and theme; everyone stands up on open floor", async () => {
    const server = await boot();
    const a = await join(server, "Maya");
    const room = serverRoom(server, a);
    const pa = room.state.players.get(a.sessionId)!;
    const notices: string[] = [];
    a.onMessage(SERVER_MESSAGE.notice, (n: { text: string }) => notices.push(n.text));
    a.send(CLIENT_MESSAGE.officeSet, { layout: "focus" });
    await waitFor(() => notices.length > 0, "refusal");
    expect(notices[0]).toMatch(/Only an admin/);
    expect(room.state.layout).toBe("clusters");

    const seat = seats().find((s) => s.kind === "desk")!;
    Object.assign(pa, { x: seat.out.x, z: seat.out.z });
    a.send(CLIENT_MESSAGE.sit, { seatId: seat.id });
    await waitFor(() => pa.seat === seat.id, "seated");
    pa.role = "admin";
    a.send(CLIENT_MESSAGE.officeSet, { layout: "focus", theme: "evening" });
    await waitFor(() => room.state.layout === "focus" && room.state.theme === "evening", "changed");
    expect(pa.seat).toBe("");
    expect(floorOf("focus").walk.isWalkable(pa.x, pa.z)).toBe(true);
    // Its own floor, not the process's: another office here may stand in another layout.
    expect(officeLayout()).toBe("clusters");
    const desk = [...seats()].find((s) => !floorOf("focus").seat(s.id))!;
    Object.assign(pa, { x: desk.out.x, z: desk.out.z });
    a.send(CLIENT_MESSAGE.sit, { seatId: desk.id }); // a chair that only the old layout has
    await new Promise((r) => setTimeout(r, 150));
    expect(pa.seat).toBe("");
    await waitFor(() => notices.some((n) => /changed the office to Focus/.test(n)), "notice");
    a.send(CLIENT_MESSAGE.officeSet, { layout: "nope", theme: "nope" });
    await new Promise((r) => setTimeout(r, 150));
    expect(room.state.layout).toBe("focus");
  });
});
