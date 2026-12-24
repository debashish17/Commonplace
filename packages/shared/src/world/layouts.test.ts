import { afterAll, describe, expect, it } from "vitest";
import { FURNITURE, LAYOUT_PRESETS, OBSTACLES, OFFICE_WALK, THEMES, WORLD, ZONES, findPath, isWalkable, layoutVersion, officeLayout, partSize, setOfficeLayout, themeById, wallPieces } from "./index.js";
import { footprint } from "./compose.js";
import { seats } from "../people/actions.js";

const overlap = (a: { x: number; z: number; w: number; d: number }, b: typeof a, slack = 0.005) =>
  a.x < b.x + b.w - slack && b.x < a.x + a.w - slack && a.z < b.z + b.d - slack && b.z < a.z + a.d - slack;

afterAll(() => { setOfficeLayout("clusters"); });

describe.each(LAYOUT_PRESETS.map((p) => p.id))("layout preset %s (M10)", (id) => {
  it("switches in place and keeps the office sound: built parts, clear of walls, every zone and seat reachable", () => {
    if (officeLayout() !== id) expect(setOfficeLayout(id)).toBe(true);
    expect(officeLayout()).toBe(id);
    const walls = WORLD.walls.flatMap(wallPieces);
    for (const p of FURNITURE) {
      const size = partSize(p.part);
      expect(size, `${p.part} has no build`).toBeDefined();
      if (!size || p.y !== 0) continue;
      const box = footprint(p, size);
      for (const w of walls) expect(overlap(box, w), `${p.part} at (${p.x}, ${p.z}) hits ${w.id}`).toBe(false);
    }
    expect(OBSTACLES.length).toBeGreaterThan(walls.length);
    const spawn = WORLD.spawn;
    expect(isWalkable(spawn.x, spawn.z)).toBe(true);
    for (const zone of ZONES) {
      const inside = { x: zone.x + zone.w / 2, z: zone.z + zone.d / 2 };
      const target = isWalkable(inside.x, inside.z) ? inside : OFFICE_WALK.nearestWalkable(inside, Math.max(zone.w, zone.d) / 2);
      expect(target && findPath(spawn, target).length, `path to ${zone.id}`).toBeGreaterThan(0);
    }
    // M11: every chair, stool and sofa can be sat on (each sofa seats two or three)
    const sittable = /^(seating\.|lounge\.(lounge-chair|accent-chair)|lounge\..*sofa)/;
    const all = seats();
    for (const f of FURNITURE.filter((p) => p.y === 0 && sittable.test(p.part))) {
      const key = `${f.part}@${f.x.toFixed(2)},${f.z.toFixed(2)}`;
      const n = all.filter((s) => s.id === key || s.id.startsWith(`${key}#`)).length;
      expect(n, `no seat on ${key}`).toBeGreaterThan(0);
      if (/sofa/.test(f.part)) expect(n, `sofa ${key}`).toBeGreaterThan(1);
    }
    expect(all.length).toBeGreaterThan(60);
    for (const s of all) expect(findPath(spawn, s.out).length, `reach ${s.id}`).toBeGreaterThan(0);
  });
});

describe("layout switching", () => {
  it("changes the desks, bumps the version, and refuses unknown or current ids", () => {
    setOfficeLayout("clusters");
    const benches = FURNITURE.filter((p) => p.part === "workstation.bench-desk-4").length;
    const v = layoutVersion();
    expect(setOfficeLayout("clusters")).toBe(false);
    expect(setOfficeLayout("nope")).toBe(false);
    expect(setOfficeLayout("focus")).toBe(true);
    expect(layoutVersion()).toBe(v + 1);
    expect(FURNITURE.filter((p) => p.part === "workstation.bench-desk-4").length).toBe(0);
    expect(FURNITURE.filter((p) => p.part === "workstation.standard-desk").length).toBeGreaterThan(40);
    expect(setOfficeLayout("social")).toBe(true);
    expect(FURNITURE.filter((p) => p.part === "workstation.bench-desk-4").length).toBe(benches / 2);
    expect(setOfficeLayout("clusters")).toBe(true);
    expect(FURNITURE.filter((p) => p.part === "workstation.bench-desk-4").length).toBe(benches);
  });

  it("has themes with distinct ids, falling back to daylight", () => {
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
    expect(themeById("nope").id).toBe("daylight");
    expect(themeById("evening").name).toBe("Evening");
  });
});
