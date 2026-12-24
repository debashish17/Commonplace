import { describe, expect, it } from "vitest";
import { CallView, PlayerView } from "@office/shared";
import { CallState, PlayerState } from "./schema.js";

describe("room schema", () => {
  it("syncs exactly the fields of PlayerView", () => {
    const synced = Object.keys(new PlayerState().toJSON()).sort();
    expect(synced).toEqual(Object.keys(PlayerView.shape).sort());
  });

  it("syncs exactly the fields of CallView", () => {
    const synced = Object.keys(new CallState().toJSON()).sort();
    expect(synced).toEqual(Object.keys(CallView.shape).sort());
  });
});
