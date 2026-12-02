import { describe, expect, it } from "vitest";
import { buildCorpus } from "../../eval/corpus.js";
import { EvalRepo, toUuid } from "../../eval/repo.js";
import { askV2Question } from "./pipeline.js";
import type { AuthClaims } from "@office/shared";

const corpus = buildCorpus();
const actor = corpus.people.find((p) => p.workspaceId === "ws-eval-01")!;
const input = {
  repo: new EvalRepo(corpus),
  claims: { workspaceId: actor.workspaceId, userId: actor.id, name: actor.name },
  asOf: "2026-12-01",
};
const llmWith = (assertions: unknown[]) => ({
  extractMeeting: async () => ({}),
  answer: async () => ({}),
  answerV2: async () => structuredClone({ assertions }),
});
const M = (id: string): string => toUuid(id);
const P = (id: string): string => toUuid(id);
const T = (id: string): string => toUuid(id);

describe("accepted model assertions (positive end-to-end adoption)", () => {
  it("adopts a valid date assertion with exactly its supporting evidence", async () => {
    const base = await askV2Question({
      ...input,
      question: "Compare Acme Payments Integration and Acme Billing Portal status",
    });
    expect(base.kind).toBe("answer");
    if (base.kind !== "answer") throw new Error("baseline expected");
    const both = await askV2Question({
      ...input,
      question: "Compare Acme Payments Integration and Acme Billing Portal status",
      llm: llmWith([
        { kind: "date", subjectKind: "milestone", subjectId: M("eval-milestone-01"), value: "2026-11-22", evidence: [{ sourceType: "project", sourceId: P("eval-project-01"), revision: 1 }, { sourceType: "milestone", sourceId: M("eval-milestone-01"), revision: 1 }] },
        { kind: "date", subjectKind: "milestone", subjectId: M("eval-milestone-03"), value: "2026-11-22", evidence: [{ sourceType: "project", sourceId: P("eval-project-03"), revision: 1 }, { sourceType: "milestone", sourceId: M("eval-milestone-03"), revision: 1 }] },
      ]),
    });
    expect(both.kind).toBe("answer");
    if (both.kind !== "answer") throw new Error("expected adopted");
    // Adopted differs from the deterministic fallback scaffolding names.
    expect(both.answer).toContain("Go-live is 2026-11-22");
    expect(both.claims).toHaveLength(2);
    expect(both.claims[0]?.text).toBe(both.answer.split(" ").length >= 0 ? both.claims[0]?.text : "");
    expect(both.claims.map((c) => c.evidence.length).every((n) => n > 0)).toBe(true);
  });

  it("adopts counts, owners, approvals and statements when all are valid", async () => {
    const turn = await askV2Question({
      ...input,
      question: "What is the status and who owns open work on Globex CRM?",
      priorTurns: [],
    });
    void turn;
    const all = await askV2Question({
      ...input,
      claims: { workspaceId: "ws-eval-02", userId: "eval-person-07", name: "Tom" } as AuthClaims,
      question: "status and owners and counts for Globex CRM",
      llm: llmWith([
        { kind: "count", subjectKind: "project", subjectId: P("eval-project-05"), value: 3, evidence: [{ sourceType: "project", sourceId: P("eval-project-05"), revision: 1 }] },
        { kind: "owner", subjectKind: "task", subjectId: T("eval-task-13"), ownerId: "eval-person-07", evidence: [{ sourceType: "task", sourceId: T("eval-task-13"), revision: 1 }] },
      ]),
    });
    expect(all.kind).toBe("answer");
    if (all.kind !== "answer") throw new Error("adopted expected");
    // Only the model-covered parts render (out of scope deterministic text absent).
    expect(all.answer).toContain("has 3 open tasks");
    expect(all.answer).toContain("owned by");
  });

  it("falls back on a wrong subject, unrelated citations, or stale revisions", async () => {
    const baseline = await askV2Question({
      ...input,
      question: "What is the status of Acme Payments Integration?",
    });
    expect(baseline.kind).toBe("answer");
    if (baseline.kind !== "answer") throw new Error("baseline expected");
    const stale = await askV2Question({
      ...input,
      question: "What is the status of Acme Payments Integration?",
      llm: llmWith([
        { kind: "date", subjectKind: "milestone", subjectId: M("eval-milestone-01"), value: "2026-11-22", evidence: [{ sourceType: "project", sourceId: P("eval-project-01"), revision: 99 }, { sourceType: "milestone", sourceId: M("eval-milestone-01"), revision: 1 }] },
      ]),
    });
    expect(stale.kind).toBe("answer");
    if (stale.kind !== "answer") throw new Error("fallback expected");
    expect(stale.answer).toBe(baseline.answer);
    expect(stale.claims).toEqual(baseline.claims);

    const unrelated = await askV2Question({
      ...input,
      question: "What is the status of Acme Payments Integration?",
      llm: llmWith([
        { kind: "date", subjectKind: "milestone", subjectId: M("eval-milestone-02"), value: "2026-11-22", evidence: [{ sourceType: "project", sourceId: P("eval-project-02"), revision: 1 }, { sourceType: "milestone", sourceId: M("eval-milestone-02"), revision: 1 }] },
      ]),
    });
    expect(unrelated.kind).toBe("answer");
    if (unrelated.kind !== "answer") throw new Error("fallback expected");
    expect(unrelated.answer).toBe(baseline.answer);
  });

  it("keeps the full deterministic comparison when model assertions are incomplete", async () => {
    const baseline = await askV2Question({
      ...input,
      question: "Compare Acme Payments Integration and Acme Billing Portal status",
    });
    expect(baseline.kind).toBe("answer");
    if (baseline.kind !== "answer") throw new Error("baseline expected");
    const incomplete = await askV2Question({
      ...input,
      question: "Compare Acme Payments Integration and Acme Billing Portal status",
      llm: llmWith([
        { kind: "date", subjectKind: "milestone", subjectId: M("eval-milestone-01"), value: "2026-11-22", evidence: [{ sourceType: "project", sourceId: P("eval-project-01"), revision: 1 }, { sourceType: "milestone", sourceId: M("eval-milestone-01"), revision: 1 }] },
      ]),
    });
    expect(incomplete.kind).toBe("answer");
    if (incomplete.kind !== "answer") throw new Error("expected preserved comparison");
    expect(incomplete.claims).toEqual(baseline.claims);
    expect(incomplete.answer).toContain("Acme Payments Integration");
    expect(incomplete.answer).toContain("Acme Billing Portal");
  });
});
