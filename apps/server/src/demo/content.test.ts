import { describe, expect, it } from "vitest";
import { addDays } from "@office/shared";
import { SEED_DAYS, aloud, daysFrom, shortly, workdayBefore } from "./content.js";

const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

describe("the demo's days", () => {
  it("are, for any day a visitor comes, in the story's order and off the weekend", () => {
    for (let i = 0; i < 400; i += 1) {
      const today = addDays("2026-12-25", i);
      const d = daysFrom(today);
      expect([d.accounts, d.kickOff, today, d.signOffFirst, d.signOff, d.launchPlan, d.pages, d.training, d.legacy, d.checklist, d.goLive, d.goLiveAsked]
        .every((day, n, all) => n === 0 || all[n - 1] < day)).toBe(true);
      const { cutOver, cutOverFirst, ...working } = d;
      expect(Object.values(working).filter((day) => [0, 6].includes(weekday(day)))).toEqual([]);
      expect([weekday(cutOver), weekday(cutOverFirst)]).toEqual([6, 6]);
      expect(d.goLive < cutOver && cutOver < addDays(today, 60)).toBe(true);
    }
  });

  it("stay where they are in the seeded office, which the tests know", () => {
    expect(SEED_DAYS).toMatchObject({ signOff: "2027-01-08", goLive: "2027-01-29", goLiveAsked: "2027-02-05" });
  });

  it("are written as people write and say them", () => {
    expect([shortly("2027-02-05"), aloud("2027-02-05")]).toEqual(["5 Feb", "5 February"]);
    expect(["2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28"].map(workdayBefore)).toEqual(["2026-12-25", "2026-12-25", "2026-12-25", "2026-12-28"]);
  });
});
