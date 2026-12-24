import { describe, expect, it } from "vitest";
import { isRoomNote, linksIn } from "./index.js";

describe("brain", () => {
  it("keeps decisions and notes from room chat, not small talk", () => {
    expect(isRoomNote("Decision: we ship the checkout fix on Monday")).toBe(true);
    expect(isRoomNote("We agreed to send Acme the plan first")).toBe(true);
    expect(isRoomNote("note - Lena prefers email over calls")).toBe(true);
    expect(isRoomNote("lunch?")).toBe(false);
    expect(isRoomNote("anyone seen my charger")).toBe(false);
  });

  it("finds [[links]]", () => {
    expect(linksIn("Lead: [[Theo Grant]]. Team: [[Priya Shah]], [[theo grant]].")).toEqual(["Theo Grant", "Priya Shah"]);
    expect(linksIn("no links [here]")).toEqual([]);
  });
});
