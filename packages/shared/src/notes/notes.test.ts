import { describe, expect, it } from "vitest";
import { VisitorNote } from "./index";

describe("a note from a visitor", () => {
  it("asks for an email address where the developer has to write back", () => {
    expect(VisitorNote.safeParse({ kind: "access", email: "ann@example.test", team: "Studio North, 6 people" }).success).toBe(true);
    expect(VisitorNote.safeParse({ kind: "access", team: "Studio North" }).success).toBe(false);
    expect(VisitorNote.safeParse({ kind: "contact", email: "ann@example.test", message: "Hello" }).success).toBe(true);
    expect(VisitorNote.safeParse({ kind: "contact", email: "not an address", message: "Hello" }).success).toBe(false);
  });
  it("takes feedback without a name or an address, but not without words", () => {
    expect(VisitorNote.safeParse({ kind: "feedback", message: "The meeting part was great." }).success).toBe(true);
    expect(VisitorNote.safeParse({ kind: "feedback", message: " " }).success).toBe(false);
  });
  it("refuses what a robot fills in, and anything too long", () => {
    expect(VisitorNote.safeParse({ kind: "feedback", message: "Hi", website: "http://spam.test" }).success).toBe(false);
    expect(VisitorNote.safeParse({ kind: "feedback", message: "x".repeat(2001) }).success).toBe(false);
  });
});
