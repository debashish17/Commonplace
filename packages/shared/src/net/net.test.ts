import { describe, expect, it } from "vitest";
import { JoinOptions, MoveIntent, MoveTarget, PlayerView, screenToIntent } from "./index.js";

describe("net contract", () => {
  it("accepts a well-formed join and rejects extra fields", () => {
    expect(JoinOptions.safeParse({ protocol: 2, displayName: "Maya", userId: "bad id!" }).success).toBe(false);
    expect(JoinOptions.safeParse({ protocol: 2, displayName: "Maya", userId: "u_maya_123" }).success).toBe(true);
    expect(JoinOptions.safeParse({ protocol: 2, displayName: "Maya", userId: "u_maya_123", role: "admin" }).success).toBe(false);
    expect(JoinOptions.safeParse({ protocol: 2, displayName: "   ", userId: "u_maya_123" }).success).toBe(false);
  });

  it("limits intents to unit axes and targets to finite numbers", () => {
    expect(MoveIntent.safeParse({ seq: 1, dx: 1, dz: -1, run: false }).success).toBe(true);
    expect(MoveIntent.safeParse({ seq: 1, dx: 2, dz: 0, run: false }).success).toBe(false);
    expect(MoveTarget.safeParse({ seq: 1, x: Number.NaN, z: 0 }).success).toBe(false);
  });

  it("keeps the synced player shape strict", () => {
    const view = { id: "a", userId: "u1", name: "Maya", status: "available", role: "member", callId: "", x: 0, z: 0, facing: 0, pose: "stand", speed: 0, lastSeq: 0, action: "", seat: "", emote: "", look: "" };
    expect(PlayerView.safeParse(view).success).toBe(true);
    expect(PlayerView.safeParse({ ...view, pose: "fly" }).success).toBe(false);
    expect(PlayerView.safeParse({ ...view, role: "owner" }).success).toBe(false);
  });

  it("maps screen directions onto the corner-on camera", () => {
    expect(screenToIntent(0, 1)).toEqual({ dx: 1, dz: -1 });
    expect(screenToIntent(1, 0)).toEqual({ dx: 1, dz: 1 });
    expect(screenToIntent(0, 0)).toEqual({ dx: 0, dz: 0 });
  });
});
