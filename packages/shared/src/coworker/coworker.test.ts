import { describe, expect, it } from "vitest";
import { ADA_DESK, adaGoal, planWalk, stepAda } from "./index.js";
import { isWalkable } from "../world/index.js";

describe("Ada, the AI coworker", () => {
  it("stays at her desk unless a business meeting is held in a room", () => {
    expect(isWalkable(ADA_DESK.x, ADA_DESK.z)).toBe(true);
    expect(adaGoal([]).zoneId).toBeNull();
    expect(adaGoal([{ privacy: "personal", place: "acme_room" }]).zoneId).toBeNull();
    expect(adaGoal([{ privacy: "business", place: "" }]).zoneId).toBeNull();
    const goal = adaGoal([{ privacy: "business", place: "acme_room" }]);
    expect(goal.zoneId).toBe("acme_room");
    expect(isWalkable(goal.point.x, goal.point.z)).toBe(true);
  });

  it("walks there along a path and stops", () => {
    const goal = adaGoal([{ privacy: "business", place: "acme_room" }]).point;
    let a = { ...ADA_DESK, facing: 0, speed: 0, path: planWalk(ADA_DESK, goal) };
    for (let i = 0; i < 2000 && a.path.length; i += 1) a = stepAda(a, 0.05);
    expect(a.path).toEqual([]);
    expect(a.speed).toBe(0);
    expect(Math.hypot(a.x - goal.x, a.z - goal.z)).toBeLessThan(1e-6);
  });
});
