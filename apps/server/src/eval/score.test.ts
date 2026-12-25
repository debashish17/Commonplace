import { describe, expect, it } from "vitest";
import type { AskResponse } from "@office/shared";
import { buildCases, CATEGORIES, COUNTS } from "./cases.js";
import { buildCorpus } from "./corpus.js";
import { scoreCase, states, summarize } from "./score.js";

describe("evaluation corpus and cases", () => {
  it("is deterministic and has the published counts per split and category", () => {
    const a = buildCases(), b = buildCases();
    expect(a).toEqual(b);
    expect(a.filter((c) => c.split === "dev")).toHaveLength(80);
    expect(a.filter((c) => c.split === "held-out")).toHaveLength(40);
    for (const cat of CATEGORIES) for (const s of ["dev", "held-out"] as const) expect(a.filter((c) => c.category === cat && c.split === s)).toHaveLength(COUNTS[cat][s]);
    expect(new Set(a.map((c) => c.id)).size).toBe(a.length);
  });
  it("keeps held-out clients out of the development questions", () => {
    const corpus = buildCorpus(), held = corpus.clients.filter((c) => c.split === "held-out").map((c) => c.name);
    expect(buildCases(corpus).filter((c) => c.split === "dev").every((c) => held.every((n) => !c.question.includes(n)))).toBe(true);
  });
  it("labels evidence with records that exist", () => {
    const corpus = buildCorpus();
    const ids = new Set(corpus.clients.flatMap((c) => [c.id, ...c.projects.flatMap((p) => [p.id, ...p.milestones.map((m) => m.id), ...p.tasks.map((t) => t.id)]), ...c.promises.map((p) => p.id), ...c.timeline.map((l) => l.id)]));
    expect(buildCases(corpus).flatMap((c) => c.evidence).every((id) => ids.has(id))).toBe(true);
  });
});

describe("scoring", () => {
  it("matches dates in the common formats and nothing else", () => {
    expect(states("Go-live is due 17 Mar 2027.", "17 Mar 2027")).toBe(true);
    expect(states("It is set for March 17.", "17 Mar 2027")).toBe(true);
    expect(states("due on the 17th of March", "17 Mar 2027")).toBe(true);
    expect(states("due 2027-03-17", "17 Mar 2027")).toBe(true);
    expect(states("due 7 Mar 2027", "17 Mar 2027")).toBe(false);
    expect(states("Status: in progress", "in progress")).toBe(true);
  });
  const base = { id: "x", split: "dev" as const, category: "current_status" as const, asker: "rosa", question: "q", evidence: ["a", "b"], facts: ["17 Mar 2027"], forbidden: ["Zed"] };
  const out = (claims: { text: string; sources: number[] }[], clientId = "c1"): AskResponse => ({ question: "q", none: claims.length === 0, claims, sources: [{ n: 1, kind: "milestone", refId: "a", clientId, title: "t", text: "t" }], options: [], by: "fixture" });
  it("scores an answer: facts, recall, citations, forbidden", () => {
    const s = scoreCase({ ...base, expect: "answer" }, out([{ text: "Due 17 Mar 2027.", sources: [1] }]), ["a", "z", "z", "z", "z", "b"], new Set(["c1"]), 10);
    expect(s).toMatchObject({ success: true, recall5: 0.5, citationsOk: true, forbiddenHit: false });
    expect(scoreCase({ ...base, expect: "answer" }, out([{ text: "Due 17 Mar 2027, says Zed.", sources: [1] }]), [], new Set(["c1"]), 1).success).toBe(false);
    expect(scoreCase({ ...base, expect: "answer" }, out([{ text: "Due 17 Mar 2027.", sources: [1] }], "hidden"), [], new Set(["c1"]), 1).citationsOk).toBe(false);
  });
  it("scores abstention", () => {
    expect(scoreCase({ ...base, expect: "abstain", facts: [] }, out([]), [], new Set(), 1).success).toBe(true);
    expect(scoreCase({ ...base, expect: "abstain", facts: [] }, out([{ text: "Something", sources: [1] }]), [], new Set(["c1"]), 1).success).toBe(false);
    expect(summarize([]).n).toBe(0);
  });
});
