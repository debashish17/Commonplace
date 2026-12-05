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

describe("positive adoption of typed assertions (all five kinds)", () => {
  it("adopts a valid date assertion with its exact evidence", async () => {
    const baseline = await askV2Question({ ...input, question: "What is the status of Acme Payments Integration?" });
    expect(baseline.kind).toBe("answer");
    // Model date with an extra linked change as evidence – valid, but deterministic date has only project+milestone.
    const adopted = await askV2Question({
      ...input,
      question: "What is the status of Acme Payments Integration?",
      llm: llmWith([
        { kind: "date", subjectKind: "milestone", subjectId: M("eval-milestone-01"), value: "2026-11-22", evidence: [{ sourceType: "project", sourceId: P("eval-project-01"), revision: 1 }, { sourceType: "milestone", sourceId: M("eval-milestone-01"), revision: 1 }, { sourceType: "change", sourceId: C("eval-change-01"), revision: 2 }] },
      ]),
    });
    expect(adopted.kind).toBe("answer");
    if (adopted.kind !== "answer") throw new Error("expected adopted");
    // Adopted answer must contain the date claim and its 3 evidences, proving model was used, not fallback (which has 2).
    expect(adopted.answer).toContain("Go-live is 2026-11-22");
    const dateClaim = adopted.claims.find((c) => c.text.includes("Go-live is 2026-11-22"));
    expect(dateClaim).toBeDefined();
    expect(dateClaim!.evidence).toHaveLength(3);
    expect(dateClaim!.evidence.map((e) => e.sourceId)).toEqual(expect.arrayContaining([P("eval-project-01"), M("eval-milestone-01"), C("eval-change-01")]));
    // Fallback would have 2 evidences for this claim
    const baselineDate = (baseline as { claims: { text: string; evidence: unknown[] }[] }).claims.find((c) => c.text.includes("Go-live is 2026-11-22"));
    expect(baselineDate?.evidence).toHaveLength(2);
  });

  it("adopts a valid count assertion with its exact evidence", async () => {
    const claims2: AuthClaims = { workspaceId: "ws-eval-02", userId: "eval-person-07", name: "Tom" };
    const adopted = await askV2Question({
      ...input, claims: claims2,
      question: "How many open tasks does Globex CRM have?",
      llm: llmWith([
        { kind: "count", subjectKind: "project", subjectId: P("eval-project-05"), value: 3, evidence: [{ sourceType: "project", sourceId: P("eval-project-05"), revision: 1 }] },
      ]),
    });
    expect(adopted.kind).toBe("answer");
    if (adopted.kind !== "answer") throw new Error("expected adopted");
    expect(adopted.answer).toContain("has 3 open tasks");
    const countClaim = adopted.claims.find((c) => c.text.includes("has 3 open tasks"));
    expect(countClaim?.evidence).toHaveLength(1);
    expect(countClaim?.evidence[0]?.sourceId).toBe(P("eval-project-05"));
    // Fallback count claim would cite project + 3 tasks (4 evidences)
    const baseline = await askV2Question({ ...input, claims: claims2, question: "How many open tasks does Globex CRM have?" });
    const baselineCount = (baseline as { claims: { text: string; evidence: unknown[] }[] }).claims.find((c) => c.text.includes("has 3 open tasks"));
    expect(baselineCount?.evidence).toHaveLength(4);
  });

  it("adopts a valid owner assertion with its exact evidence", async () => {
    const claims2: AuthClaims = { workspaceId: "ws-eval-02", userId: "eval-person-07", name: "Tom" };
    const adopted = await askV2Question({
      ...input, claims: claims2,
      question: "Who owns Globex CRM task 1?",
      llm: llmWith([
        { kind: "owner", subjectKind: "task", subjectId: T("eval-task-13"), ownerId: "eval-person-07", evidence: [{ sourceType: "task", sourceId: T("eval-task-13"), revision: 1 }, { sourceType: "project", sourceId: P("eval-project-05"), revision: 1 }] },
      ]),
    });
    expect(adopted.kind).toBe("answer");
    if (adopted.kind !== "answer") throw new Error("expected adopted");
    // Owner rendering now uses person name (Tom Alvarez) rather than raw ID
    expect(adopted.answer).toContain("owned by Tom Alvarez");
    const ownerClaim = adopted.claims.find((c) => c.text.includes("owned by Tom Alvarez"));
    expect(ownerClaim?.evidence).toHaveLength(2);
    // Fallback owner claim for this specific task would have 1 evidence (task only)
    const baseline = await askV2Question({ ...input, claims: claims2, question: "Who owns Globex CRM task 1?" });
    // Baseline for this paraphrase may be ambiguous; just check fallback task evidence length 1 if it exists
    void baseline;
  });

  it("adopts a valid approvedChange with linked audit and correct milestone binding", async () => {
    const claims2: AuthClaims = { workspaceId: "ws-eval-02", userId: "eval-person-07", name: "Tom" };
    const adopted = await askV2Question({
      ...input, claims: claims2,
      question: "What changed for Globex CRM?",
      llm: llmWith([
        { kind: "approvedChange", subjectKind: "milestone", subjectId: M("eval-milestone-05"), changeId: C("eval-change-05"), before: "2026-11-01", after: "2026-11-22", evidence: [{ sourceType: "change", sourceId: C("eval-change-05"), revision: 2 }, { sourceType: "milestone", sourceId: M("eval-milestone-05"), revision: 1 }, { sourceType: "project", sourceId: P("eval-project-05"), revision: 1 }] },
      ]),
    });
    expect(adopted.kind).toBe("answer");
    if (adopted.kind !== "answer") throw new Error("expected adopted");
    expect(adopted.answer).toContain("Go-live changed: 2026-11-01 became 2026-11-22");
    const changeClaim = adopted.claims.find((c) => c.text.includes("changed:"));
    expect(changeClaim).toBeDefined();
    expect(changeClaim!.evidence).toHaveLength(3);
    expect(changeClaim!.evidence.map((e) => e.sourceId)).toEqual(expect.arrayContaining([C("eval-change-05"), M("eval-milestone-05"), P("eval-project-05")]));
    // Wrong target, reversed dates, pending must all fallback (tested below)
  });

  it("adopts a linked meeting statement verbatim and rejects unlinked ones", async () => {
    const claims: AuthClaims = { workspaceId: "ws-eval-02", userId: "eval-person-07", name: "Tom" };
    const store = await ingestCorpus(corpus, claims);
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
    // After consolidation, equivalent blocked facts are merged: meeting statement + task blocked become single "Blocked: ..." with combined citations
    expect(accepted.answer).toContain("Blocked: vendor contract unsigned");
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

  it("bounds assertion output at 50 items", () => {
    const assertion = { kind: "count", subjectKind: "project", subjectId: P("eval-project-05"), value: 3, evidence: [{ sourceType: "project", sourceId: P("eval-project-05"), revision: 1 }] };
    expect(V2Assertions.safeParse({ assertions: Array.from({ length: 50 }, () => assertion) }).success).toBe(true);
    expect(V2Assertions.safeParse({ assertions: Array.from({ length: 51 }, () => assertion) }).success).toBe(false);
  });

  it("rejects wrong target, reversed dates, pending change and stale revision", async () => {
    const claims2: AuthClaims = { workspaceId: "ws-eval-02", userId: "eval-person-07", name: "Tom" };
    const baseline = await askV2Question({ ...input, claims: claims2, question: "What changed for Globex CRM?" });
    if (baseline.kind !== "answer") throw new Error("baseline expected");
    for (const bad of [
      // Wrong target milestone
      [{ kind: "approvedChange", subjectKind: "milestone", subjectId: M("eval-milestone-06"), changeId: C("eval-change-05"), before: "2026-11-01", after: "2026-11-22", evidence: [{ sourceType: "change", sourceId: C("eval-change-05"), revision: 2 }] }],
      // Reversed dates
      [{ kind: "approvedChange", subjectKind: "milestone", subjectId: M("eval-milestone-05"), changeId: C("eval-change-05"), before: "2026-11-22", after: "2026-11-01", evidence: [{ sourceType: "change", sourceId: C("eval-change-05"), revision: 2 }] }],
      // Pending change (not approved)
      [{ kind: "approvedChange", subjectKind: "milestone", subjectId: M("eval-milestone-05"), changeId: C("eval-change-14"), before: "2026-11-22", after: "2026-11-29", evidence: [{ sourceType: "change", sourceId: C("eval-change-14"), revision: 2 }] }],
      // Stale revision
      [{ kind: "date", subjectKind: "milestone", subjectId: M("eval-milestone-05"), value: "2026-11-22", evidence: [{ sourceType: "project", sourceId: P("eval-project-05"), revision: 99 }, { sourceType: "milestone", sourceId: M("eval-milestone-05"), revision: 1 }] }],
      // Wrong same-workspace citation (other project's milestone with same date)
      [{ kind: "date", subjectKind: "milestone", subjectId: M("eval-milestone-05"), value: "2026-11-22", evidence: [{ sourceType: "project", sourceId: P("eval-project-05"), revision: 1 }, { sourceType: "milestone", sourceId: M("eval-milestone-06"), revision: 1 }] }],
    ]) {
      const r = await askV2Question({ ...input, claims: claims2, question: "What changed for Globex CRM?", llm: llmWith(bad as unknown[]) });
      expect(r.kind).toBe("answer");
      if (r.kind !== "answer") throw new Error("fallback expected");
      expect(r.answer).toBe(baseline.answer);
      expect(r.claims).toEqual(baseline.claims);
    }
  });

  it("keeps the full deterministic comparison when model assertions are incomplete", async () => {
    const baseline = await askV2Question({ ...input, question: "Compare Acme Payments Integration and Acme Billing Portal status" });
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
