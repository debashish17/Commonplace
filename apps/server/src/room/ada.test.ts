import { describe, expect, it } from "vitest";
import { ADA_DESK, floorOf, onFeetIn, zoneAt, type Seat } from "@office/shared";
import { AdaMoves, type AdaView } from "./ada.js";
import { AdaState } from "./schema.js";

const floor = floorOf("clusters");
const meeting = [{ privacy: "business", place: "acme_room" }];
const inRoom = floor.seats.filter((s) => zoneAt(s.x, s.z)?.id === "acme_room");
const atTable = inRoom.filter((s) => s.table && !s.table.part.startsWith("workstation."));
const away = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

/** Ada at work, with a clock of her own. `go` moves it on, one tick at a time, until it is so or `seconds` are over. */
function atWork() {
  const ada = new AdaState(), moves = new AdaMoves(ada), view: AdaView & { taken: (s: Seat) => boolean } = { floor, calls: [], others: [], taken: () => false, standing: () => 0 };
  moves.start(floor);
  let now = 0;
  const go = (seconds: number, there: () => boolean = () => false) => {
    const end = now + seconds * 1000;
    while (now < end && !there()) moves.step((now += 50), view);
  };
  return { ada, moves, view, go, seconds: () => now / 1000 };
}
const seatOf = (ada: AdaState) => floor.seat(ada.seat);

describe("Ada moving about", () => {
  it("is at her desk, in her chair, when the office opens", () => {
    const { ada, go } = atWork();
    expect(ada.activity).toBe("desk");
    expect(seatOf(ada)?.kind).toBe("desk");
    expect(away(ada, ADA_DESK)).toBeLessThan(3);
    const at = { x: ada.x, z: ada.z };
    go(5);
    expect({ x: ada.x, z: ada.z }).toEqual(at);
  });

  it("comes to a business meeting, sits down at the table with the others, and goes back to her desk after", () => {
    const { ada, view, go, seconds } = atWork(), desk = ada.seat;
    const people = [atTable[0].id, atTable[1].id];
    view.taken = (s) => people.includes(s.id);
    view.calls = meeting;
    go(60, () => ada.activity === "meeting");
    expect(seconds()).toBeLessThan(40);
    expect(ada.zoneId).toBe("acme_room");
    expect(atTable.map((s) => s.id)).toContain(ada.seat);   // not at the desk across the room
    expect(people).not.toContain(ada.seat);
    view.calls = [];
    go(60, () => ada.activity === "desk");
    expect(ada.seat).toBe(desk);
  });

  it("does not move before she is on her feet, and is walked round while her chair is out", () => {
    const { ada, moves, view, go, seconds } = atWork(), seat = seatOf(ada)!;
    go(10);
    view.calls = meeting;
    go(0.1);
    expect(ada).toMatchObject({ seat: "", activity: "walking" });
    const at = { x: ada.x, z: ada.z }, up = seconds() + onFeetIn(seat, seat.out, 60);
    expect(at).toEqual({ x: expect.closeTo(seat.out.x, 4), z: expect.closeTo(seat.out.z, 4) });
    go(up - seconds() - 0.1);
    expect({ x: ada.x, z: ada.z }).toEqual(at);
    expect(moves.busy(seconds() * 1000)?.id).toBe(seat.id);
    go(1);
    expect(away(ada, at)).toBeGreaterThan(0.5);
    expect(moves.busy(seconds() * 1000 + 3000)).toBeNull();
  });

  it("stays out of a private conversation", () => {
    const { ada, view, go } = atWork();
    view.calls = [{ privacy: "personal", place: "acme_room" }, { privacy: "business", place: "" }];
    go(5);
    expect(ada.activity).toBe("desk");
  });

  it("gives her chair to somebody who has none, and stands", () => {
    const { ada, view, go } = atWork();
    view.calls = meeting;
    go(60, () => ada.activity === "meeting");
    const hers = ada.seat;
    expect(hers).not.toBe("");
    // everybody else has a chair but one, and hers is the only one left
    const others = atTable.map((s) => s.id).filter((id) => id !== hers);
    view.taken = (s) => others.includes(s.id);
    view.standing = () => 1;
    go(30, () => ada.seat === "" && ada.activity === "meeting");
    expect(ada).toMatchObject({ seat: "", activity: "meeting", zoneId: "acme_room", speed: 0 });
    expect(floor.walk.isWalkable(ada.x, ada.z)).toBe(true);
    go(10);
    expect(ada.seat).toBe("");   // she does not take it again
  });

  it("takes another chair when somebody is quicker", () => {
    const undisturbed = atWork();
    undisturbed.view.calls = meeting;
    undisturbed.go(60, () => undisturbed.ada.activity === "meeting");
    const wanted = undisturbed.ada.seat;
    const { ada, view, go } = atWork();
    view.calls = meeting;
    go(3);
    expect(ada.activity).toBe("walking");
    view.taken = (s) => s.id === wanted;
    go(60, () => ada.activity === "meeting");
    expect(atTable.map((s) => s.id)).toContain(ada.seat);
    expect(ada.seat).not.toBe(wanted);
  });
});
