import { describe, expect, it } from "vitest";
import { RateLimit } from "./limits.js";

describe("RateLimit", () => {
  it("allows so many in a window, per key, and starts again after it", () => {
    let now = 0;
    const limit = new RateLimit(2, 1000, () => now);
    expect([limit.allow("a"), limit.allow("a"), limit.allow("a"), limit.allow("b")]).toEqual([true, true, false, true]);
    now = 999;
    expect(limit.allow("a")).toBe(false); // a refused one does not push the wait further out
    now = 1000;
    expect(limit.allow("a")).toBe(true);
    limit.forget("a");
    expect(limit.allow("a")).toBe(true);
  });
});
