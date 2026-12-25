import { describe, expect, it } from "vitest";
import { ADA_DESK, AgentStep, CHOICES_MAX, adaGoal, planWalk, stepAda } from "./index.js";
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

describe("a step of the agent", () => {
  it("trims a long list of choices instead of refusing the answer, without citation numbers", () => {
    const step = AgentStep.parse({ type: "reply", reply: "Which one?", options: ["Go-live at Acme Co [1]", "Go-live at Acme Co", " ", ...Array.from({ length: 12 }, (_, i) => `Record ${i} [2, 3]`)] });
    expect(step.type === "reply" && step.options).toEqual(["Go-live at Acme Co", ...Array.from({ length: CHOICES_MAX - 1 }, (_, i) => `Record ${i}`)]);
    expect(AgentStep.parse({ type: "reply", reply: "Done." })).toMatchObject({ options: [], drafts: [] });
  });
});
