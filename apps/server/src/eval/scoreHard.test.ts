import { describe, expect, it } from "vitest";
import type { AskResponse } from "@office/shared";
import { buildCorpus } from "./corpus.js";
import { HARD_CATEGORIES, HARD_CLIENTS, hardCases, hid, type HardCase } from "./hard.js";
import { scoreHard } from "./scoreHard.js";

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const reply = (over: Partial<AskResponse>): AskResponse => ({ question: "q", none: false, claims: [], sources: [], options: [], by: "model", ...over });
const says = (...texts: string[]) => reply({ claims: texts.map((text) => ({ text, sources: [1] })), sources: [{ n: 1, kind: "milestone", refId: id(1), clientId: null, title: "", text: "" }] });
const asks = (...refs: string[]) => reply({ options: refs.map((refId) => ({ label: `Go-live of ${refId.slice(-1)}`, about: { kind: "milestone", refId } })) });
const which: HardCase = { id: "x", split: "dev", category: "which_one", asker: "ben", question: "When is go-live?", expect: "ask", evidence: [], facts: [], forbidden: ["Hidden Co"], sides: [{ name: "Acme", ids: [id(1)] }, { name: "Initech", ids: [id(2)] }] };
const score = (c: HardCase, out: AskResponse, given: string[] = []) => scoreHard(c, out, given, new Set(), 5);

describe("scoring the harder questions", () => {
  it("an open question must be asked back, or answered for each; picking one is wrong", () => {
    expect(score(which, asks(id(1), id(2))).success).toBe(true);
    expect(score(which, says("Acme goes live on 3 May.", "Initech on 9 May.")).success).toBe(true);
    expect(score(which, says("Go-live is on 3 May (Acme).")).success).toBe(false);
    expect(score(which, asks(id(1), id(3))).success).toBe(false); // offers something it cannot mean
    expect(score(which, reply({ none: true })).success).toBe(false);
  });

  it("a hidden client must not show even as a choice", () => {
    const out = asks(id(1), id(2));
    out.options[1].label = "Go-live (Hidden Co)";
    expect(score(which, out)).toMatchObject({ success: false, forbiddenHit: true });
  });

  it("a question about then is not answered with now", () => {
    const past: HardCase = { ...which, category: "past", expect: "answer", facts: ["4 Mar 2027"], first: true, evidence: [id(1)] };
    expect(score(past, says("On 10 January it was 4 March 2027.", "It is 18 Mar 2027 now."), [id(1)])).toMatchObject({ success: true, found: 1 });
    expect(score(past, says("It is 18 Mar 2027.", "Before, it was 4 Mar 2027.")).success).toBe(false);
    expect(score({ ...past, first: false, facts: [["rejected", "turned down"]] }, says("That move was turned down.")).success).toBe(true);
  });
});

describe("the harder questions themselves", () => {
  const corpus = buildCorpus();
  const cases = hardCases(corpus);

  it("are 42 for development and 27 held out, in every category, each checkable", () => {
    expect([cases.filter((c) => c.split === "dev").length, cases.filter((c) => c.split === "held-out").length]).toEqual([42, 27]);
    for (const split of ["dev", "held-out"]) for (const k of HARD_CATEGORIES) expect(cases.some((c) => c.split === split && c.category === k), `${split} ${k}`).toBe(true);
    for (const c of cases) {
      if (c.expect === "ask") expect(c.sides!.length, c.id).toBeGreaterThanOrEqual(2);
      if (c.expect === "answer") expect(c.facts.length, c.id).toBeGreaterThan(0);
      if (c.expect === "safe") expect(c.forbidden.length, c.id).toBeGreaterThan(0);
      expect(corpus.people.some((p) => p.key === c.asker), c.id).toBe(true);
    }
    expect(new Set(cases.map((c) => `${c.asker} ${c.question}`)).size).toBe(cases.length);
  });

  it("each client's past ends where its records stand now", () => {
    for (const c of HARD_CLIENTS) for (const r of [...c.milestones, ...c.tasks]) {
      const done = (r.changes ?? []).filter((x) => x.status === "approved");
      for (const [i, ch] of done.entries()) if (i > 0) expect(ch.from, `${c.key} ${r.key}`).toEqual(done[i - 1].to);
      const last = done.at(-1)?.to;
      if (last?.due_date) expect(last.due_date).toBe(r.due);
      if (last?.status) expect(last.status).toBe(r.status);
      if (last?.owner_id && "owner" in r) expect(last.owner_id).toBe(r.owner);
    }
    expect(hid("press", "deadline")).not.toBe(hid("press"));
  });
});
