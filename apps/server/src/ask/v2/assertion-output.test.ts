import { describe, expect, it } from "vitest";
import { buildCorpus } from "../../eval/corpus.js";
import { EvalRepo, toUuid } from "../../eval/repo.js";
import { ingestCorpus } from "../../eval/v2run.js";
import { askV2Question } from "./pipeline.js";
import { V2Assertions, type AuthClaims } from "@office/shared";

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
const C = (id: string): string => toUuid(id);
const MEET = (id: string): string => toUuid(id);

describe("positive adoption of typed assertions", () => {
  it("adopts valid model facts without dropping other requested owners", async () => {
    const result = await askV2Question({
      ...input,
      claims: { workspaceId: "ws-eval-02", userId: "eval-person-07", name: "Tom" },
      question: "status and owners and counts for Globex CRM",
      llm: llmWith([
        { kind: "date", subjectKind: "milestone", subjectId: M("eval-milestone-05"), value: "2026-11-22", evidence: [{ sourceType: "project", sourceId: P("eval-project-05"), revision: 1 }, { sourceType: "milestone", sourceId: M("eval-milestone-05"), revision: 1 }] },
        { kind: "count", subjectKind: "project", subjectId: P("eval-project-05"), value: 3, evidence: [{ sourceType: "project", sourceId: P("eval-project-05"), revision: 1 }] },
        { kind: "owner", subjectKind: "task", subjectId: T("eval-task-13"), ownerId: "eval-person-07", evidence: [{ sourceType: "task", sourceId: T("eval-task-13"), revision: 1 }] },
      ]),
    });
    if (result.kind !== "answer") throw new Error("expected answer");
    // Fallback cites project + three tasks for the count; this proves adoption.
    expect(result.claims.find((c) => c.text.includes("has 3 open tasks"))?.evidence).toHaveLength(1);
    for (const owner of ["eval-person-07", "eval-person-08", "eval-person-09"]) {
      expect(result.answer).toContain(`owned by ${owner}`);
    }
  });

  it("bounds assertion output at 50 items", () => {
    const assertion = { kind: "count", subjectKind: "project", subjectId: P("eval-project-05"), value: 3, evidence: [{ sourceType: "project", sourceId: P("eval-project-05"), revision: 1 }] };
    expect(V2Assertions.safeParse({ assertions: Array.from({ length: 50 }, () => assertion) }).success).toBe(true);
    expect(V2Assertions.safeParse({ assertions: Array.from({ length: 51 }, () => assertion) }).success).toBe(false);
  });
  it("adopts both sides of a comparison with exactly their supporting evidence", async () => {
    const baseline = await askV2Question({
      ...input,
      question: "Compare Acme Payments Integration and Acme Billing Portal status",
    });
    expect(baseline.kind).toBe("answer");
    if (baseline.kind !== "answer") throw new Error("expected baseline");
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
    expect(both.answer).toContain("Go-live is 2026-11-22");
    expect(both.claims).toHaveLength(2);
    expect(both.claims.map((c) => c.text)).toEqual(
      baseline.claims.map((c) => c.text),
    );
    expect(both.claims.map((c) => c.evidence.length)).toEqual(baseline.claims.map((c) => c.evidence.length));
  });

  it("adopts a verified date + count + owner set and rejects an incomplete scope", async () => {
    const claims2: AuthClaims = { workspaceId: "ws-eval-02", userId: "eval-person-07", name: "Tom" };
    const result = await askV2Question({
      ...input,
      claims: claims2,
      question: "status and owners and counts for Globex CRM",
      llm: llmWith([
        { kind: "date", subjectKind: "milestone", subjectId: M("eval-milestone-05"), value: "2026-11-22", evidence: [{ sourceType: "project", sourceId: P("eval-project-05"), revision: 1 }, { sourceType: "milestone", sourceId: M("eval-milestone-05"), revision: 1 }] },
        { kind: "count", subjectKind: "project", subjectId: P("eval-project-05"), value: 3, evidence: [{ sourceType: "project", sourceId: P("eval-project-05"), revision: 1 }] },
        { kind: "owner", subjectKind: "task", subjectId: T("eval-task-13"), ownerId: "eval-person-07", evidence: [{ sourceType: "task", sourceId: T("eval-task-13"), revision: 1 }] },
        { kind: "owner", subjectKind: "task", subjectId: T("eval-task-14"), ownerId: "eval-person-08", evidence: [{ sourceType: "task", sourceId: T("eval-task-14"), revision: 1 }] },
        { kind: "owner", subjectKind: "task", subjectId: T("eval-task-15"), ownerId: "eval-person-09", evidence: [{ sourceType: "task", sourceId: T("eval-task-15"), revision: 1 }] },
        { kind: "approvedChange", subjectKind: "milestone", subjectId: M("eval-milestone-05"), changeId: C("eval-change-05"), before: "2026-11-01", after: "2026-11-22", evidence: [{ sourceType: "change", sourceId: C("eval-change-05"), revision: 2 }] },
      ]),
    });
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") throw new Error("expected adopted");
    expect(result.answer).toContain("Go-live is 2026-11-22");
    expect(result.answer).toContain("has 3 open tasks");
    expect(result.answer).toContain("owned by eval-person-07");
    expect(result.claims).toHaveLength(5);

    const missingOwners = await askV2Question({
      ...input,
      claims: claims2,
      question: "status and owners and counts for Globex CRM",
      llm: llmWith([
        { kind: "date", subjectKind: "milestone", subjectId: M("eval-milestone-05"), value: "2026-11-22", evidence: [{ sourceType: "project", sourceId: P("eval-project-05"), revision: 1 }, { sourceType: "milestone", sourceId: M("eval-milestone-05"), revision: 1 }] },
        { kind: "count", subjectKind: "project", subjectId: P("eval-project-05"), value: 3, evidence: [{ sourceType: "project", sourceId: P("eval-project-05"), revision: 1 }] },
      ]),
    });
    // Model dropped the owners the question asked for: deterministic wins whole.
    expect(missingOwners.kind).toBe("answer");
    if (missingOwners.kind !== "answer") throw new Error("fallback expected");
    expect(missingOwners.answer).toContain("owned by eval-person-07");
  });

  it("adopts a linked meeting statement verbatim and rejects unlinked ones", async () => {
    const claims: AuthClaims = { workspaceId: "ws-eval-02", userId: "eval-person-07", name: "Tom" };
    const store = await ingestCorpus(corpus, claims);
    // A meeting whose text documents the blocker and is LINKED to Globex CRM.
    const documents = await store.documents(claims);
    let linkedMeetingId: string | null = null;
    let excerpt = "";
    for (const doc of documents) {
      if (doc.sourceType !== "meeting" || !/Blocked because/i.test(doc.text)) continue;
      const links = await store.linksForMeeting(claims, doc.sourceId);
      if (links.length === 0) continue;
      linkedMeetingId = doc.sourceId;
      excerpt = /Blocked because[^.]*[.]/.exec(doc.text)?.[0] ?? doc.text;
      break;
    }
    expect(linkedMeetingId).toBeTruthy();
    const accepted = await askV2Question({
      repo: input.repo, store, claims,
      question: "Why is Globex CRM delayed?",
      llm: llmWith([
        { kind: "statement", subjectKind: "meeting", subjectId: linkedMeetingId!, excerpt, evidence: [{ sourceType: "meeting", sourceId: linkedMeetingId!, revision: 1 }] },
      ]),
    });
    expect(accepted.kind).toBe("answer");
    if (accepted.kind !== "answer") throw new Error("expected adoption");
    expect(accepted.answer).toContain(`Meeting statement: ${excerpt}`);
    const unrelated = await askV2Question({
      repo: input.repo, store, claims,
      question: "Why is Globex CRM delayed?",
      llm: llmWith([
        { kind: "statement", subjectKind: "meeting", subjectId: MEET("eval-meeting-013"), excerpt: "This meeting is unrelated.", evidence: [{ sourceType: "meeting", sourceId: MEET("eval-meeting-013"), revision: 1 }] },
      ]),
    });
    if (unrelated.kind === "answer") {
      expect(unrelated.answer).not.toContain("unrelated");
    }
    expect(unrelated.kind).toBe("answer");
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
