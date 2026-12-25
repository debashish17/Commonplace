import { describe, expect, it } from "vitest";
import { BODIES, OFFICE_WALK, canDrinkAt, canRecolour, clipFor, defaultLook, emoteClip, emoteSeconds, meshesFor, readLook, seatById, seatNear, seats, ZONES } from "../index.js";

describe("seats", () => {
  it("finds the office's chairs, each with a walkable spot to stand up to", () => {
    const all = seats();
    expect(all.length).toBeGreaterThan(150);
    expect(all.filter((s) => s.kind === "desk").length).toBeGreaterThan(100);
    expect(new Set(all.map((s) => s.id)).size).toBe(all.length);
    for (const s of all) {
      expect(OFFICE_WALK.isWalkable(s.out.x, s.out.z)).toBe(true);
      expect(Math.hypot(s.out.x - s.x, s.out.z - s.z)).toBeLessThan(1.6);
    }
  });

  it("offers the nearest free seat in reach, and none out of reach", () => {
    const s = seats().find((x) => x.kind === "desk")!;
    expect(seatNear(s.out)).not.toBeNull();
    expect(seatNear(s.out, 1.6, new Set(seats().map((x) => x.id)))).toBeNull();
    expect(seatNear({ x: -50, z: -50 })).toBeNull();
    expect(seatById(s.id)).toEqual(s);
  });

  it("serves drinks only in kitchens", () => {
    const tea = ZONES.find((z) => z.id === "tea_point")!;
    expect(canDrinkAt({ x: tea.x + tea.w / 2, z: tea.z + tea.d / 2 })).toBe(true);
    const room = ZONES.find((z) => z.id === "acme_room")!;
    expect(canDrinkAt({ x: room.x + 1, z: room.z + 1 })).toBe(false);
  });
});

describe("looks", () => {
  it("defaults to the body picked from the id, and reads only valid looks", () => {
    const d = defaultLook("someone");
    expect(BODIES.map((b) => b.id)).toContain(d.body);
    expect(readLook("", "someone")).toEqual(d);
    expect(readLook("{bad json", "someone")).toEqual(d);
    expect(readLook(JSON.stringify({ ...d, body: "nobody" }), "someone")).toEqual(d);
    const mine = { body: "megan", top: "#33475b", bottom: null, shoes: "#1b1b1b", hair: "#b8473a", accessory: "glasses" };
    expect(readLook(JSON.stringify(mine), "someone")).toEqual(mine);
    expect(readLook(JSON.stringify({ ...mine, top: "red" }), "someone")).toEqual(d);
  });

  it("recolours the outer top layer only, and not a single-mesh body", () => {
    const joe = BODIES.find((b) => b.id === "joe")!;
    expect(meshesFor(joe, "top")).toEqual(["Suit"]);
    expect(meshesFor(BODIES.find((b) => b.id === "megan")!, "top")).toEqual(["Shirt"]);
    const lewis = BODIES.find((b) => b.id === "lewis")!;
    expect(canRecolour(lewis, "top")).toBe(false);
    expect(canRecolour(joe, "hair")).toBe(true);
  });
});

describe("moves for actions", () => {
  const body = BODIES.find((b) => b.build === "f")!;
  it("plays emotes first, then seated and drink moves, then walking at speed", () => {
    expect(clipFor(body, "stand", 0, "", "wave").clip).toBe("wave");
    expect(clipFor(body, "stand", 0, "type", "clap").clip).toBe("sit_clap");
    expect(clipFor(body, "stand", 0, "type", "shrug").clip).toBe("type");
    expect(clipFor(body, "stand", 0, "sit", "", true).clip).toBe("sit_talk");
    expect(clipFor(body, "stand", 0, "drink", "").clip).toBe("drink");
    expect(clipFor(body, "walk", 1.23, "", "")).toEqual({ clip: "walk_f", rate: 1 });
    expect(clipFor(body, "stand", 0, "", "").clip).toBe("idle");
  });
  it("knows which emotes work seated and how long each lasts", () => {
    expect(emoteClip("shrug", true)).toBeNull();
    expect(emoteSeconds("wave", false)).toBeCloseTo(1.6, 1);
    expect(emoteSeconds("laugh", false)).toBeLessThanOrEqual(6);
  });
});
