import { describe, expect, it, vi } from "vitest";
import { acceptedSendCounts, sendCaption } from "./sender.js";

describe("sendCaption", () => {
  it("sends trimmed text as caption_send with a timestamp", () => {
    const room = { send: vi.fn() };
    const before = Date.now();
    expect(sendCaption(room, "  moving go-live  ", true)).toBe(true);
    expect(room.send).toHaveBeenCalledTimes(1);
    const [type, payload] = room.send.mock.calls[0] as [string, Record<string, unknown>];
    expect(type).toBe("caption_send");
    expect(payload["text"]).toBe("moving go-live");
    expect(payload["final"]).toBe(true);
    expect(typeof payload["ts"]).toBe("number");
    expect((payload["ts"] as number) >= before).toBe(true);
  });

  it("sends interim segments as non-final", () => {
    const room = { send: vi.fn() };
    expect(sendCaption(room, "moving go-", false)).toBe(true);
    expect(room.send.mock.calls[0][1]).toMatchObject({ final: false });
  });

  it("drops blank text without touching the room", () => {
    const room = { send: vi.fn() };
    expect(sendCaption(room, "   ", true)).toBe(false);
    expect(room.send).not.toHaveBeenCalled();
  });

  it("counts accepted sends monotonically and never counts dropped blanks", () => {
    // Follow-up distinction (lead review of d978327): recognizer segments
    // handed to the send path include empty results; only validated,
    // socket-bound segments may count as accepted (server-bound).
    const room = { send: vi.fn() };
    const base = acceptedSendCounts();
    expect(sendCaption(room, "moving go-", false)).toBe(true);
    expect(sendCaption(room, "moving go-live", true)).toBe(true);
    expect(sendCaption(room, "   ", true)).toBe(false);
    expect(sendCaption(room, "", false)).toBe(false);
    const after = acceptedSendCounts();
    expect(after.acceptedInterim - base.acceptedInterim).toBe(1);
    expect(after.acceptedFinal - base.acceptedFinal).toBe(1);
  });
});
