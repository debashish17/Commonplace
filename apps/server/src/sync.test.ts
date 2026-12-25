import { describe, expect, it } from "vitest";
import { batches, clip, oneAtATime } from "./sync.js";

describe("oneAtATime", () => {
  it("runs one at a time; callers during a run share one fresh run after it", async () => {
    const log: string[] = [];
    let release: (() => void)[] = [];
    let n = 0;
    const work = oneAtATime(async () => {
      const id = ++n;
      log.push(`start ${id}`);
      await new Promise<void>((r) => release.push(r));
      log.push(`end ${id}`);
      return id;
    });
    const first = work();
    const second = work();
    const third = work();
    await Promise.resolve();
    expect(log).toEqual(["start 1"]);
    release.shift()!();
    expect(await first).toBe(1);
    await new Promise((r) => setTimeout(r, 0));
    release.shift()!();
    expect(await Promise.all([second, third])).toEqual([2, 2]);
    expect(log).toEqual(["start 1", "end 1", "start 2", "end 2"]);
    release = [];
  });

  it("goes on after a failure", async () => {
    let fail = true;
    const work = oneAtATime(async () => {
      if (fail) throw new Error("no");
      return "ok";
    });
    await expect(work()).rejects.toThrow("no");
    fail = false;
    expect(await work()).toBe("ok");
  });
});

describe("clip and batches", () => {
  it("cuts long text at a word", () => {
    expect(clip("short", 10)).toBe("short");
    expect(clip("one two three four", 12)).toBe("one two…");
    expect(clip("x".repeat(50), 10)).toHaveLength(10);
  });
  it("splits rows", () => {
    expect(batches([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});
