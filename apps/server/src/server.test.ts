import { describe, expect, it } from "vitest";
import { databaseCheck } from "./server.js";

describe("the check on the database", () => {
  it("says whether it answers", async () => {
    expect(await databaseCheck(async () => 1)()).toBe(true);
    expect(await databaseCheck(async () => { throw new Error("gone"); })()).toBe(false);
  });

  it("asks once in ten seconds, however many ask", async () => {
    let asked = 0, now = 0;
    const up = databaseCheck(async () => { asked += 1; if (asked > 1) throw new Error("gone"); }, () => now);
    expect(await Promise.all([up(), up(), up()])).toEqual([true, true, true]);
    now = 9_999;
    expect(await up()).toBe(true);
    expect(asked).toBe(1);
    now = 10_000;
    expect(await up()).toBe(false);
    expect(asked).toBe(2);
  });

  it("does not wait for a database that never answers", async () => {
    const started = Date.now();
    expect(await databaseCheck(() => new Promise(() => undefined))()).toBe(false);
    expect(Date.now() - started).toBeLessThan(4_500);
  });
});
