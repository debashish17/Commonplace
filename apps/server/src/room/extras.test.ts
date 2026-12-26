import { MapSchema } from "@colyseus/schema";
import { TICK_DT, floorOf, zoneAt, type Seat } from "@office/shared";
import { describe, expect, it } from "vitest";
import { Extras, type ExtrasView } from "./extras.js";
import { ExtraState } from "./schema.js";

/** A fixed sequence instead of Math.random, so every run is the same. */
function seeded(seed: number): () => number {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

function office(otherSeats: string[] = []) {
  const floor = floorOf("clusters");
  const states = new MapSchema<ExtraState>();
  const extras = new Extras(states, seeded(7));
  const view: ExtrasView = {
    floor,
    others: () => [],
    taken: (seat: Seat, id: string) => otherSeats.includes(seat.id) || extras.sitsIn(seat.id, id),
  };
  return { floor, states, extras, view };
}

const zoneOf = (floor: ReturnType<typeof floorOf>, seatId: string) => {
  const seat = floor.seat(seatId)!;
  return zoneAt(seat.x, seat.z)?.id ?? "";
};

describe("the demo office's colleagues", () => {
  it("start at desks of their own, in the teams' area", () => {
    const { floor, states, extras, view } = office();
    extras.start(0, view);
    const seats = [...states.values()].map((e) => e.seat);
    expect(seats).toHaveLength(4);
    expect(new Set(seats).size).toBe(4);
    for (const id of seats) {
      expect(floor.seat(id)?.kind).toBe("desk");
      expect(zoneOf(floor, id)).toMatch(/^team_/);
    }
  });

  it("leave a seat somebody else is in alone", () => {
    const first = office();
    first.extras.start(0, first.view);
    const wanted = [...first.states.values()].map((e) => e.seat);
    const { states, extras, view } = office(wanted);
    extras.start(0, view);
    for (const e of states.values()) expect(wanted).not.toContain(e.seat);
  });

  it("go on a break and come back, and never share a seat", () => {
    const { floor, states, extras, view } = office();
    extras.start(0, view);
    const breaks = new Set<string>();
    let now = 0;
    for (let i = 0; i < 20 * 60 * 8; i++) {   // eight minutes of ticks
      now += TICK_DT * 1000;
      extras.step(now, view);
      const seated = [...states.values()].filter((e) => e.seat).map((e) => e.seat);
      expect(new Set(seated).size).toBe(seated.length);
      for (const e of states.values()) if (e.seat && e.activity === "break") breaks.add(zoneOf(floor, e.seat));
    }
    expect(breaks.size).toBeGreaterThan(0);
    for (const zone of breaks) expect(zone).not.toMatch(/^team_|room|pod|focus|huddle|boardroom|meeting/);
  });
});
