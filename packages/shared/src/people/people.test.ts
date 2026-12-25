import { describe, expect, it } from "vitest";
import { BODIES, CORE_MOVES, PEOPLE, bodyFor, hipsScale, moveFor, walkFor } from "./index";

describe("people", () => {
  it("has the baked cast and the core moves the office plays", () => {
    expect(BODIES.length).toBeGreaterThanOrEqual(2);
    const core = CORE_MOVES.clips.map((c) => c.name);
    for (const name of ["idle", "walk_m", "walk_f", "jog"]) expect(core).toContain(name);
    for (const name of ["walk_m", "walk_f", "jog"]) expect(PEOPLE.metresPerSecond[name]).toBeGreaterThan(0);
  });

  it("gives a person the same body every time, and spreads people over the cast", () => {
    expect(bodyFor("abc").id).toBe(bodyFor("abc").id);
    const used = new Set(Array.from({ length: 200 }, (_, i) => bodyFor(`person-${i}`).id));
    expect(used.size).toBe(BODIES.length);
  });

  it("walks women and men with their own walk", () => {
    const f = BODIES.find((b) => b.build === "f");
    const m = BODIES.find((b) => b.build === "m");
    if (f) expect(walkFor(f)).toBe("walk_f");
    if (m) expect(walkFor(m)).toBe("walk_m");
  });

  it("plays travelling moves at the person's ground speed, within limits", () => {
    const body = BODIES[0];
    const walk = walkFor(body);
    const natural = PEOPLE.metresPerSecond[walk];
    expect(moveFor(body, "walk", natural)).toEqual({ clip: walk, rate: 1 });
    expect(moveFor(body, "walk", natural * 10).rate).toBe(2);
    expect(moveFor(body, "walk", 0.01).rate).toBe(0.5);
    expect(moveFor(body, "jog", 3).clip).toBe("jog");
    expect(moveFor(body, "stand", 0)).toEqual({ clip: "idle", rate: 1 });
  });

  it("scales the hips to each body", () => {
    for (const b of BODIES) expect(hipsScale(b)).toBeCloseTo(b.hipsHeight / PEOPLE.movesHipsHeight);
  });
});
