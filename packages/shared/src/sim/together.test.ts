import { describe, expect, it } from "vitest";
import { LAYOUT_PRESETS, PERSON_GAP, SIT_FROM, TICK_DT, WALK_SPEED, WalkMap, floorOf, inTheWay, spawnPlayer, stepPlayer, type Point, type SimPlayer } from "../index.js";

const length = (path: Point[]) => path.slice(1).reduce((sum, q, i) => sum + Math.hypot(q.x - path[i].x, q.z - path[i].z), 0);
const away = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);

/** Everybody sets off at once. Who has arrived is out of the way. How long each took, in seconds, and Infinity for never. */
function walkTogether(walks: { from: Point; to: Point }[], walk: WalkMap, longest: number): { seconds: number[]; people: SimPlayer[]; nearest: number } {
  const people = walks.map(({ from }) => spawnPlayer(from)), seconds = walks.map(() => Infinity);
  let nearest = Infinity;
  for (let tick = 0; tick * TICK_DT < longest && seconds.includes(Infinity); tick += 1) {
    people.forEach((p, i) => {
      if (seconds[i] < Infinity) return;
      const others = people.filter((q, j) => j !== i && inTheWay(q.pose) && seconds[j] === Infinity);
      stepPlayer(p, tick === 0 ? { kind: "target", ...walks[i].to } : null, TICK_DT, walk, others);
      for (const q of others) nearest = Math.min(nearest, away(p, q));
      if (tick > 0 && !p.route.length) seconds[i] = tick * TICK_DT;
    });
  }
  return { seconds, people, nearest };
}

/** A 12 x 8 m floor cut in two by a wall at x = 6 with a gap in it, `gap` wide. */
const gapFloor = (gap: number) => new WalkMap([
  { id: "wall:n", x: 5.95, z: 0, w: 0.1, d: 4 - gap / 2 }, { id: "wall:s", x: 5.95, z: 4 + gap / 2, w: 0.1, d: 4 - gap / 2 },
], { width: 12, depth: 8 });

describe("people who walk at the same time", () => {
  it("pass each other in a doorway, coming from both sides", () => {
    for (const gap of [1.0, 1.1, 1.6]) {
      const walk = gapFloor(gap);
      const { seconds, people } = walkTogether([{ from: { x: 2, z: 4 }, to: { x: 10, z: 4 } }, { from: { x: 10, z: 4 }, to: { x: 2, z: 4 } }], walk, 20);
      expect(Math.max(...seconds), `gap of ${gap} m`).toBeLessThan(8 / WALK_SPEED + 4);
      expect(away(people[0], { x: 10, z: 4 })).toBeLessThan(0.05);
      expect(away(people[1], { x: 2, z: 4 })).toBeLessThan(0.05);
    }
  });

  it("turn their shoulders to get past somebody who stands in a narrow doorway", () => {
    const walk = gapFloor(1.0), p = spawnPlayer({ x: 2, z: 4 }), inDoor = { x: 6, z: 4.2 };
    stepPlayer(p, { kind: "target", x: 10, z: 4 }, TICK_DT, walk, [inDoor]);
    let nearest = Infinity, ticks = 0;
    for (; ticks < 300 && p.route.length; ticks += 1) {
      stepPlayer(p, null, TICK_DT, walk, [inDoor]);
      nearest = Math.min(nearest, away(p, inDoor));
    }
    expect(away(p, { x: 10, z: 4 })).toBeLessThan(0.05);
    expect(ticks * TICK_DT).toBeLessThan(8 / WALK_SPEED + 3);
    expect(nearest).toBeLessThan(PERSON_GAP);   // no other way past
    expect(nearest).toBeGreaterThan(0.29);
  });

  it("go on by another way when somebody has pushed them behind a corner", () => {
    const walk = gapFloor(1.0), p = spawnPlayer({ x: 2, z: 4 });
    stepPlayer(p, { kind: "target", x: 10, z: 4 }, TICK_DT, walk);
    // put down beside the doorway: straight on is the wall
    Object.assign(p, { x: 5.6, z: 2.2 });
    const beside = { x: 5.2, z: 2.2 };
    for (let i = 0; i < 400 && p.route.length; i += 1) stepPlayer(p, null, TICK_DT, walk, i < 40 ? [beside] : []);
    expect(away(p, { x: 10, z: 4 })).toBeLessThan(0.05);
  });

  it("stop beside somebody who stands where they are going", () => {
    const walk = gapFloor(1.6), p = spawnPlayer({ x: 7, z: 4 }), there = { x: 10, z: 4 };
    stepPlayer(p, { kind: "target", ...there }, TICK_DT, walk, [there]);
    for (let i = 0; i < 200; i += 1) stepPlayer(p, null, TICK_DT, walk, [there]);
    expect(p).toMatchObject({ pose: "stand", speed: 0, route: [] });
    expect(away(p, there)).toBeGreaterThanOrEqual(PERSON_GAP - 1e-9);
    expect(away(p, there)).toBeLessThan(PERSON_GAP + 0.2);
  });

  it("all get to their seats in good time, eight at once, in every layout", () => {
    for (const { id } of LAYOUT_PRESETS) {
      const { seats, walk, spawn } = floorOf(id);
      for (const first of [0, 40, 95, 150, 210]) {
        const walks = Array.from({ length: 8 }, (_, i) => ({
          from: walk.nearestWalkable({ x: spawn.x + (i % 2) * 0.6, z: spawn.z - Math.floor(i / 2) * 0.6 }, 1.5)!,
          to: seats[(first + i) % seats.length].out,
        }));
        const alone = walks.map(({ from, to }) => length(walk.findPath(from, to)) / WALK_SPEED);
        const { seconds, people } = walkTogether(walks, walk, 60);
        people.forEach((p, i) => {
          expect(seconds[i] - alone[i], `${id}, seats from ${first}, person ${i}`).toBeLessThan(4);
          expect(away(p, walks[i].to)).toBeLessThan(SIT_FROM);
          expect(walk.isWalkable(p.x, p.z)).toBe(true);
        });
      }
    }
  });
});
