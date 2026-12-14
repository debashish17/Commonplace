import { afterEach, describe, expect, it, vi } from "vitest";
import { acceptedSendCounts, sendCaption } from "./sender.js";

describe("sendCaption", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("throttles interim floods but never delays or drops finals", () => {
    // Regression (V2-3B resume diagnosis): the server drops over-budget
    // caption_sends including finals in interim floods. The sender must
    // space interims and always let finals through immediately. This test
    // runs first in the file so the module throttle state starts clean.
    const room = { send: vi.fn() };
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const base = acceptedSendCounts();

    expect(sendCaption(room, "i", false)).toBe(true); // first interim
    now += 50;
    expect(sendCaption(room, "i2", false)).toBe(false); // inside 125ms window: dropped here
    expect(sendCaption(room, "i final words", true)).toBe(true); // final never throttled
    now += 74; // 124ms after the sent interim
    expect(sendCaption(room, "i3", false)).toBe(false);
    now += 1; // exactly 125ms
    expect(sendCaption(room, "i4", false)).toBe(true);
    now += 10;
    expect(sendCaption(room, "another final", true)).toBe(true);

    const after = acceptedSendCounts();
    expect(after.acceptedInterim - base.acceptedInterim).toBe(2);
    expect(after.acceptedFinal - base.acceptedFinal).toBe(2);
    expect(room.send).toHaveBeenCalledTimes(4);
  });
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
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    now += 1000; // clear the throttle window left by earlier tests
    const base = acceptedSendCounts();
    expect(sendCaption(room, "moving go-", false)).toBe(true);
    now += 1000;
    expect(sendCaption(room, "moving go-live", true)).toBe(true);
    expect(sendCaption(room, "   ", true)).toBe(false);
    expect(sendCaption(room, "", false)).toBe(false);
    const after = acceptedSendCounts();
    expect(after.acceptedInterim - base.acceptedInterim).toBe(1);
    expect(after.acceptedFinal - base.acceptedFinal).toBe(1);
  });
});
