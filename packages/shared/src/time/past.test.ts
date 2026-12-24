import { describe, expect, it } from "vitest";
import { asOf, searchWords } from "./past.js";

const today = "2026-12-25"; // a Friday
const day = (q: string) => asOf(q, today)?.day;

describe("questions about the past", () => {
  it("works out the day they mean", () => {
    expect(day("What was the go-live date last week?")).toBe("2026-12-18");
    expect(day("What was the status of the audit yesterday?")).toBe("2026-12-24");
    expect(day("Who owned the audit three days ago, and was it late?")).toBe("2026-12-22");
    expect(day("What was the status of Acme on 10 December?")).toBe("2026-12-10");
    expect(day("What was the status of Acme on Dec 10th, 2026?")).toBe("2026-12-10");
    expect(day("As of 2026-11-30, when was the go-live?")).toBe("2026-11-30");
    expect(day("Was the redirect blocked on 5 January?")).toBe("2026-01-05"); // the last 5 January there was
    expect(day("Was the redirect blocked last Monday?")).toBe("2026-12-21");
    expect(day("Was the redirect blocked on Friday?")).toBe("2026-12-18"); // not today
    expect(day("What was the go-live date originally?")).toBeNull();
    expect(asOf("What was the original go-live date?", today)).toEqual({ day: null, rest: "What was the go-live date?" });
  });

  it("leaves the rest of the question for searching", () => {
    expect(asOf("What was the go-live date for Acme last week?", today)?.rest).toBe("What was the go-live date for Acme?");
    expect(asOf("As of 10 December, what was the status of Globex?", today)?.rest).toBe(", what was the status of Globex?");
  });

  it("is not about the past: now, the future, and what somebody did", () => {
    expect(asOf("When is the go-live?", today)).toBeNull();
    expect(asOf("Is the go-live on 29 January?", today)).toBeNull();
    expect(asOf("What was agreed for 29 January 2027?", today)).toBeNull();
    expect(asOf("Who changed the design sign-off date last week?", today)).toBeNull();
    expect(asOf("What did we promise Acme last week?", today)).toBeNull();
    expect(asOf("What happened yesterday?", today)).toBeNull();
  });

  it("searches without vague words, and with real dates", () => {
    expect(searchWords("Who changed the design sign-off date last week?", today)).toBe("Who changed the design sign-off date?");
    expect(searchWords("What did we agree on 10 December?", today)).toBe("What did we agree on 10 December?");
    expect(searchWords("When is the go-live?", today)).toBe("When is the go-live?");
  });
});
