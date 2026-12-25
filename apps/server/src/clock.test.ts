import { describe, expect, it } from "vitest";
import { happenedDay, officeZone } from "./clock.js";

describe("the office's clock", () => {
  it("follows OFFICE_TZ when it changes, and refuses what is not a zone", () => {
    const own = officeZone({});
    expect(officeZone({ OFFICE_TZ: "Asia/Kolkata" })).toBe("Asia/Kolkata");
    expect(officeZone({ OFFICE_TZ: " Europe/Paris " })).toBe("Europe/Paris");
    for (let i = 0; i < 2; i += 1) expect(() => officeZone({ OFFICE_TZ: "Mars/Base" })).toThrow(/not a time zone/);
    expect(officeZone({})).toBe(own);
  });

  it("writes the day something happened, from a date or a text", () => {
    const noon = "2027-01-29T12:00:00Z"; // the same day in most of the world
    expect(happenedDay(noon)).toBe(happenedDay(new Date(noon)));
    expect(happenedDay(noon)).toMatch(/^(28|29|30) Jan 2027$/);
  });
});
