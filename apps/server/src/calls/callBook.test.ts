import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SERVER_MESSAGE, type Status } from "@office/shared";
import { OfficeState, PlayerState } from "../room/schema.js";
import { CallBook } from "./callBook.js";

type Sent = { to: string; type: string; message: unknown };

function setup() {
  const state = new OfficeState();
  const sent: Sent[] = [];
  const granted: { to: string; callId: string }[] = [];
  const invited: Record<string, string[]> = {};
  const book = new CallBook(state, {
    send: (to, type, message) => sent.push({ to, type, message }),
    grant: (to, callId) => granted.push({ to, callId }),
    guestRooms: (id) => invited[id] ?? [],
  }, 1000);
  const add = (id: string, status: Status = "available") => {
    const p = new PlayerState();
    p.id = id;
    p.userId = `u_${id}`;
    p.name = id[0].toUpperCase() + id.slice(1);
    p.status = status;
    state.players.set(id, p);
    return p;
  };
  const ofType = (type: string, to?: string) => sent.filter((s) => s.type === type && (!to || s.to === to));
  const noticesTo = (to: string) => ofType(SERVER_MESSAGE.notice, to).map((s) => (s.message as { text: string }).text);
  return { state, book, sent, granted, invited, add, ofType, noticesTo };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("CallBook", () => {
  it("lets a guest into invited rooms only, and call only people inside them (M3, Q47)", () => {
    const { state, book, invited, add, ofType, noticesTo } = setup();
    const sam = add("sam");
    sam.role = "guest";
    invited.sam = ["acme_room"];
    const maya = add("maya");
    book.joinRoom("sam", "boardroom");
    expect(sam.callId).toBe("");
    expect(noticesTo("sam").at(-1)).toMatch(/only the rooms you're invited to/);
    book.start("sam", "maya");
    expect(ofType(SERVER_MESSAGE.ring, "maya")).toHaveLength(0);
    expect(noticesTo("sam").at(-1)).toMatch(/rooms you're invited to/);
    book.joinRoom("maya", "acme_room");
    book.joinRoom("sam", "acme_room");
    expect(state.calls.get(maya.callId)?.members.length).toBe(1);
    const knocks = ofType(SERVER_MESSAGE.knock, "maya");
    expect(knocks).toHaveLength(1);
    book.admit("maya", "acme_room", "sam", true);
    expect(sam.callId).toBe(maya.callId);
  });

  it("lets members call a guest and guests call people in their room", () => {
    const { book, invited, add, ofType } = setup();
    const sam = add("sam");
    sam.role = "guest";
    invited.sam = ["acme_room"];
    add("maya");
    book.start("maya", "sam");
    expect(ofType(SERVER_MESSAGE.ring, "sam")).toHaveLength(1);
    const theo = add("theo");
    theo.x = 15; // inside the Acme room
    theo.z = 3;
    book.start("sam", "theo");
    expect(ofType(SERVER_MESSAGE.ring, "theo")).toHaveLength(1);
  });

  it("rings an available person, and both are in one call once they accept", () => {
    const { state, book, add, ofType, granted } = setup();
    const maya = add("maya");
    const arjun = add("arjun");
    book.start("maya", "arjun");
    const ring = ofType(SERVER_MESSAGE.ring, "arjun")[0].message as { callId: string; fromName: string };
    expect(ring.fromName).toBe("Maya");
    expect(maya.callId).toBe(ring.callId);
    book.answer("arjun", ring.callId, true);
    const call = state.calls.get(ring.callId)!;
    expect([...call.members]).toEqual(["maya", "arjun"]);
    expect(call.kind).toBe("call");
    expect(call.privacy).toBe("personal");
    expect(arjun.callId).toBe(call.id);
    expect(granted.map((g) => g.to)).toEqual(["maya", "arjun"]);
  });

  it("ends the call when the callee declines", () => {
    const { state, book, add, ofType, noticesTo } = setup();
    const maya = add("maya");
    add("arjun");
    book.start("maya", "arjun");
    const { callId } = ofType(SERVER_MESSAGE.ring, "arjun")[0].message as { callId: string };
    book.answer("arjun", callId, false);
    expect(state.calls.size).toBe(0);
    expect(maya.callId).toBe("");
    expect(noticesTo("maya")).toContain("Arjun declined.");
  });

  it("turns an unanswered ring into a call request", () => {
    const { state, book, add, ofType } = setup();
    add("maya");
    add("arjun");
    book.start("maya", "arjun");
    vi.advanceTimersByTime(1000);
    expect(state.calls.size).toBe(0);
    expect(ofType(SERVER_MESSAGE.ringEnded, "arjun")).toHaveLength(1);
    expect(book.requestsFor("u_arjun").map((r) => r.fromName)).toEqual(["Maya"]);
  });

  it("never rings busy or DND people (Q47)", () => {
    const { book, add, ofType, noticesTo } = setup();
    add("maya");
    add("sam", "busy");
    add("ada", "dnd");
    book.start("maya", "sam");
    book.start("maya", "ada");
    expect(ofType(SERVER_MESSAGE.ring)).toHaveLength(0);
    expect(book.requestsFor("u_sam")).toHaveLength(1);
    expect(book.requestsFor("u_ada")).toHaveLength(0);
    expect(noticesTo("maya")[1]).toMatch(/do not disturb/);
  });

  it("makes a meeting when a third person joins, and keeps it one", () => {
    const { state, book, add, ofType } = setup();
    add("maya");
    add("arjun");
    add("priya");
    book.start("maya", "arjun");
    const { callId } = ofType(SERVER_MESSAGE.ring, "arjun")[0].message as { callId: string };
    book.answer("arjun", callId, true);
    book.start("arjun", "priya");
    book.answer("priya", callId, true);
    const call = state.calls.get(callId)!;
    expect(call.kind).toBe("meeting");
    book.leave("priya");
    expect(state.calls.get(callId)?.kind).toBe("meeting");
    book.leave("arjun");
    expect(state.calls.size).toBe(0);
  });

  it("requests rather than rings someone already in a call", () => {
    const { book, add, ofType } = setup();
    add("maya");
    add("arjun");
    add("priya");
    book.start("maya", "arjun");
    const { callId } = ofType(SERVER_MESSAGE.ring, "arjun")[0].message as { callId: string };
    book.answer("arjun", callId, true);
    book.start("priya", "maya");
    expect(ofType(SERVER_MESSAGE.ring, "maya")).toHaveLength(0);
    expect(book.requestsFor("u_maya")[0].fromName).toBe("Priya");
  });

  it("lets the first person into a room, then knocks; an admit lets the next one in", () => {
    const { state, book, add, ofType } = setup();
    add("maya");
    const arjun = add("arjun");
    book.joinRoom("maya", "acme_room");
    const call = state.calls.get("room-acme_room")!;
    expect(call.kind).toBe("meeting");
    expect(call.privacy).toBe("business");
    book.joinRoom("arjun", "acme_room");
    expect(arjun.callId).toBe("");
    expect(ofType(SERVER_MESSAGE.knock, "maya")).toHaveLength(1);
    book.admit("maya", "acme_room", "arjun", true);
    expect(arjun.callId).toBe("room-acme_room");
    expect(call.members.length).toBe(2);
  });

  it("walks straight into an open room and refuses at a locked one", () => {
    const { state, book, add, noticesTo } = setup();
    add("maya");
    const arjun = add("arjun");
    const priya = add("priya");
    book.joinRoom("maya", "meeting_a");
    book.setAccess("maya", "meeting_a", "open");
    book.joinRoom("arjun", "meeting_a");
    expect(arjun.callId).toBe("room-meeting_a");
    book.setAccess("maya", "meeting_a", "locked");
    book.joinRoom("priya", "meeting_a");
    expect(priya.callId).toBe("");
    expect(noticesTo("priya")[0]).toMatch(/locked/);
    expect(state.access.get("meeting_a")).toBe("locked");
  });

  it("only lets people inside change the door", () => {
    const { state, book, add } = setup();
    add("maya");
    book.setAccess("maya", "meeting_a", "open");
    expect(state.access.get("meeting_a")).toBe("knock");
  });

  it("lets anyone switch to personal, only the starter to business (Q7a)", () => {
    const { state, book, add } = setup();
    add("maya");
    add("arjun");
    book.joinRoom("maya", "acme_room");
    book.setAccess("maya", "acme_room", "open");
    book.joinRoom("arjun", "acme_room");
    const call = state.calls.get("room-acme_room")!;
    book.setPrivacy("arjun", call.id, "personal");
    expect(call.privacy).toBe("personal");
    book.setPrivacy("arjun", call.id, "business");
    expect(call.privacy).toBe("personal");
    book.setPrivacy("maya", call.id, "business");
    expect(call.privacy).toBe("business");
  });

  it("cleans up after someone who leaves the office mid-ring", () => {
    const { state, book, add, ofType } = setup();
    add("maya");
    add("arjun");
    book.start("maya", "arjun");
    book.gone("maya");
    state.players.delete("maya");
    expect(state.calls.size).toBe(0);
    expect(ofType(SERVER_MESSAGE.ringEnded, "arjun")).toHaveLength(1);
  });
});
