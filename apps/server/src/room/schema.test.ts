import { describe, expect, it } from "vitest";
import { PlayerView } from "@office/shared";
import { PlayerState } from "./schema.js";

describe("room schema", () => {
  it("syncs exactly the fields of PlayerView", () => {
    const synced = Object.keys(new PlayerState().toJSON()).sort();
    expect(synced).toEqual(Object.keys(PlayerView.shape).sort());
  });
});
