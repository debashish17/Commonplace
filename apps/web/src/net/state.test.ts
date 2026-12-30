import { describe, expect, it } from "vitest";
import type { ChatMessage, PlayerView } from "@office/shared";
import { changedHands, mergeMessages, othersHere, withPerson, type Person } from "./state";

const view = (id: string, more: Partial<PlayerView> = {}): PlayerView => ({
  id, userId: `user-${id}`, name: id, x: 1, z: 1, facing: 0, pose: "stand", speed: 0, lastSeq: 0,
  status: "available", role: "member", callId: "", action: "", seat: "", emote: "", look: "", ...more,
});
const said = (id: string, at: number): ChatMessage => ({ id, channel: "office", fromUserId: "u", fromName: "U", text: id, at });

describe("what lists show of people", () => {
  it("stays the same object while somebody only walks", () => {
    const people = withPerson({}, view("a"));
    expect(withPerson(people, view("a", { x: 9, z: 9, pose: "walk", speed: 2, lastSeq: 7 }))).toBe(people);
    expect(withPerson(people, view("a", { status: "busy" })).a.status).toBe("busy");
  });

  it("lists everyone else once, whatever number of windows they have open", () => {
    const p = (id: string, userId: string): Person => ({ id, userId, name: id, status: "available", role: "member", callId: "" });
    const people = { a: p("a", "maya"), b: p("b", "theo"), c: p("c", "theo"), d: p("d", "maya") };
    expect(othersHere({ people, selfId: "a" }).map((x) => x.id)).toEqual(["b"]);
  });
});

describe("rooms that change hands", () => {
  const room = (zoneId: string, clientId: string | null, projectId: string | null = null) => ({ zoneId, clientId, projectId });
  it("are those given, taken back or given to another, and no others", () => {
    expect(changedHands([room("a", "acme"), room("b", "globex"), room("c", "initech")], [room("a", "acme"), room("b", "acme"), room("d", null, "site")])).toEqual(["b", "c", "d"]);
    expect(changedHands([room("a", "acme")], [room("a", "acme")])).toEqual([]);
  });
});

describe("chat history", () => {
  it("joins what was kept with what arrived while it was loading, each once and in order", () => {
    expect(mergeMessages([said("1", 1), said("2", 2)], [said("2", 2), said("3", 3)]).map((m) => m.id)).toEqual(["1", "2", "3"]);
    expect(mergeMessages([], Array.from({ length: 250 }, (_, i) => said(String(i), i)))).toHaveLength(200);
  });
});
