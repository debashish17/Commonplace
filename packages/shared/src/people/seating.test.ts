import { describe, expect, it } from "vitest";
import {
  CHAIRS, LAYOUT_PRESETS, chairAt, floorOf, handsOn, intoSeat, layoutOf, onFeetIn, outOfSeat, seatedIn, squeeze, stepBack, upIn, walkRound, type Seat,
} from "../index.js";

const everySeat = LAYOUT_PRESETS.flatMap(({ id }) => floorOf(id).seats.map((seat) => ({ seat, world: layoutOf(id).world })));
const moving = everySeat.map(({ seat }) => seat).find((s) => s.part === "seating.task-chair-black" && s.kind === "desk")!;
const sofa = everySeat.map(({ seat }) => seat).find((s) => s.part === "lounge.sofa-2-seater")!;

describe("getting onto a seat", () => {
  it("goes through nothing, at any seat of any layout", () => {
    expect(everySeat.length).toBeGreaterThan(700);
    for (const { seat, world } of everySeat) {
      expect(squeeze(seat, CHAIRS[seat.part], seat.way, world), `${seat.id} (${seat.table?.part ?? "no table"})`).toBeLessThan(0.035);   // clothes and cushions give way by this much
    }
  });

  it("starts where they stand, ends in front of the chair, and never jumps", () => {
    for (const seat of [moving, sofa]) {
      const chair = CHAIRS[seat.part], from = intoSeat(seat, seat.out);
      const start = walkRound(chair, seat.way, from, 0), end = walkRound(chair, seat.way, from, 1, undefined, 0), c = chairAt(seat.way, 1);
      expect(Math.hypot(start.x - from.x, start.z - from.z)).toBeLessThan(1e-6);
      expect(end.x).toBeCloseTo(Math.sin(c.turn) * (chair.hips + stepBack()), 6);
      expect(end.z).toBeCloseTo(c.z + Math.cos(c.turn) * (chair.hips + stepBack()), 6);
      let was = start;
      for (let t = 0.01; t <= 1; t += 0.01) {
        const p = walkRound(chair, seat.way, from, t);
        expect(Math.hypot(p.x - was.x, p.z - was.z), `${seat.part} at ${t.toFixed(2)}`).toBeLessThan(0.08);
        was = p;
      }
    }
  });

  it("walks round the chair, not over it", () => {
    const chair = CHAIRS[moving.part], from = intoSeat(moving, moving.out);
    for (let t = 0.3; t < 1; t += 0.02) {
      const p = walkRound(chair, moving.way, from, t), c = chairAt(moving.way, t);
      expect(Math.hypot(p.x, p.z - c.z)).toBeGreaterThan(0.33);   // half a chair's width
    }
  });

  it("pulls the chair out and brings it to the table, without a jump", () => {
    const { way } = moving;
    expect(chairAt(way, 0)).toEqual({ z: -0, turn: 0 });
    expect(chairAt(way, 1).z).toBeCloseTo(-way.sit, 9);
    expect(chairAt(way, 3)).toEqual({ z: -way.work, turn: 0 });
    let was = chairAt(way, 0);
    for (let u = 0.01; u <= 3; u += 0.01) {
      const c = chairAt(way, u);
      expect(Math.abs(c.z - was.z)).toBeLessThan(0.06);
      expect(Math.abs(c.turn - was.turn)).toBeLessThan(0.12);
      was = c;
    }
  });

  it("takes a few seconds, and somebody who has hardly sat down is up at once", () => {
    for (const { seat } of everySeat) {
      expect(seatedIn(seat, seat.out)).toBeGreaterThan(1.8);
      expect(seatedIn(seat, seat.out)).toBeLessThan(6);
      expect(upIn(seat)).toBeLessThan(3.2);
      expect(onFeetIn(seat, seat.out, 0)).toBe(0);
      expect(onFeetIn(seat, seat.out, 60)).toBeLessThan(upIn(seat));
    }
  });
});

describe("what is in front of a seat", () => {
  it("is a keyboard only at a desk: nobody types at a meeting table", () => {
    const kinds = (test: (s: Seat) => boolean) => new Set(everySeat.map(({ seat }) => seat).filter(test).map((s) => s.kind));
    expect(kinds((s) => Boolean(s.table?.part.startsWith("meeting.")))).toEqual(new Set(["chair"]));
    expect(kinds((s) => Boolean(s.table?.part.startsWith("kitchen.")))).toEqual(new Set(["chair"]));
    for (const { seat } of everySeat) {
      expect(seat.kind === "desk").toBe(Boolean(seat.table?.keys));
      if (seat.kind === "desk") expect(seat.table!.part).toMatch(/^workstation\./);
    }
  });

  it("has the keys ahead of the sitter, over the desk and within reach", () => {
    for (const { seat } of everySeat) {
      const { table } = seat;
      if (!table?.keys) continue;
      expect(Math.abs(table.keys.x)).toBeLessThan(0.2);
      expect(table.keys.z).toBeGreaterThan(table.edge);
      expect(table.keys.z).toBeLessThan(0.65);
    }
  });

  it("is to put the hands on at a table, not in front of a sofa", () => {
    expect(handsOn(CHAIRS[moving.part], moving.table)).toBe(true);
    const low = everySeat.map(({ seat }) => seat).find((s) => s.part.startsWith("lounge.sofa") && s.table)!;
    expect(low.table!.part).toMatch(/coffee-table$/);
    expect(handsOn(CHAIRS[low.part], low.table)).toBe(false);
  });
});

describe("a seat's own frame", () => {
  it("has the sitter's way ahead as z and their left as x, and leads back", () => {
    const seat = { x: 3, z: 4, facing: Math.PI / 2 };   // looks along +x
    const ahead = intoSeat(seat, { x: 5, z: 4 }), left = intoSeat(seat, { x: 3, z: 3 });
    expect([ahead.x, ahead.z]).toEqual([expect.closeTo(0, 9), expect.closeTo(2, 9)]);
    expect([left.x, left.z]).toEqual([expect.closeTo(1, 9), expect.closeTo(0, 9)]);
    const back = outOfSeat(seat, ahead);
    expect([back.x, back.z]).toEqual([expect.closeTo(5, 9), expect.closeTo(4, 9)]);
  });
});
