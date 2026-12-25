import { describe, expect, it } from "vitest";
import { AskRequest, citeChecked, type Retrieved } from "./index.js";

const r = (title: string): Retrieved => ({ kind: "promise", refId: title, clientId: "c", title, text: title });
const retrieved = [r("a"), r("b"), r("c")];

describe("ask: cited answers only", () => {
  it("keeps claims citing retrieved records and renumbers the sources in order of use", () => {
    const out = citeChecked({ none: false, claims: [{ text: "x", sources: [3] }, { text: "y", sources: [1, 3] }] }, retrieved, "q", "model");
    expect(out.none).toBe(false);
    expect(out.claims).toEqual([{ text: "x", sources: [1] }, { text: "y", sources: [2, 1] }]);
    expect(out.sources.map((s) => [s.n, s.title])).toEqual([[1, "c"], [2, "a"]]);
  });

  it("drops claims citing anything not retrieved; nothing left means no record", () => {
    const out = citeChecked({ none: false, claims: [{ text: "made up", sources: [4] }, { text: "half", sources: [1, 9] }] }, retrieved, "q", "model");
    expect(out).toMatchObject({ none: true, claims: [], sources: [] });
    expect(citeChecked({ none: true, claims: [{ text: "x", sources: [1] }] }, retrieved, "q", "model").none).toBe(true);
  });

  it("validates questions", () => {
    expect(AskRequest.safeParse({ question: "  What did we promise Acme? " }).data?.question).toBe("What did we promise Acme?");
    expect(AskRequest.safeParse({ question: "x" }).success).toBe(false);
    expect(AskRequest.safeParse({ question: "y".repeat(301) }).success).toBe(false);
  });
});
