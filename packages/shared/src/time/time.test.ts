import { describe, expect, it, vi } from "vitest";
import { addDays, dayIn, isDay, longDay } from "./index.js";

describe("days", () => {
  it("knows which day it is where the office is", () => {
    const late = new Date("2027-01-04T20:00:00Z"); // 01:30 on the 5th in India
    expect(dayIn("Asia/Kolkata", late)).toBe("2027-01-05");
    expect(dayIn("UTC", late)).toBe("2027-01-04");
  });
  it("accepts only days that exist", () => {
    expect(isDay("2027-02-28")).toBe(true);
    expect(isDay("2028-02-29")).toBe(true);
    for (const bad of ["2027-02-30", "2027-13-01", "5 Feb", "tomorrow", "", null, 5]) expect(isDay(bad)).toBe(false);
  });
  it("counts and writes days", () => {
    expect(addDays("2027-02-27", 2)).toBe("2027-03-01");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
    expect(longDay("2027-01-29")).toBe("29 Jan 2027");
  });
  it("makes one formatter for a zone, not one for every date", () => {
    dayIn("Asia/Kolkata");
    const made = vi.spyOn(Intl, "DateTimeFormat");
    for (let i = 0; i < 20; i += 1) dayIn("Asia/Kolkata", new Date(i * 1e10));
    expect(made).not.toHaveBeenCalled();
    made.mockRestore();
  });
});
