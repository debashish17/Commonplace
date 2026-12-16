import { describe, expect, it } from "vitest";
import { buildCorpus } from "../../eval/corpus.js";
import { EvalRepo, toUuid } from "../../eval/repo.js";
import { ingestCorpus } from "../../eval/v2run.js";
import { askV2Question } from "./pipeline.js";
import { resetContexts } from "./context.js";

const corpus = buildCorpus();
const to = (s: string) => toUuid(s);

// Mixed question OUTSIDE reviewer wording: uses "assigned to handle" not "handling the work"
describe("intent completeness: compound paraphrases preserved", () => {
  it("preserves count + responsibility via assigned paraphrase (outside review wording)", async () => {
    resetContexts();
    const actor = corpus.people.find((p) => p.id === "eval-person-07")!;
    const claims = { workspaceId: actor.workspaceId, userId: actor.id, name: actor.name };
    const repo = new EvalRepo(corpus);
    const store = await ingestCorpus(corpus, claims);
    const result = await askV2Question({
      repo,
      store,
      claims,
      question: "How many open tasks does Globex CRM have, and who is assigned to handle them?",
      asOf: "2026-12-01",
      llm: {
        extractMeeting: async () => ({}),
        answer: async () => ({}),
        plan: async () => ({ intents: ["count", "owner_lookup"], operations: ["structured_current"], entities: [], limit: 50 }),
        answerV2: async () => ({ assertions: [] }),
      },
    });
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") throw new Error("expected answer");
    expect(result.answer).toContain("3 open tasks");
    expect(result.answer).toContain("owned by");
    expect(result.answer).toContain("Tom Alvarez");
    expect(result.answer).toContain("Sara Kim");
  });

  it("preserves dates + blocker explanation", async () => {
    resetContexts();
    const actor = corpus.people.find((p) => p.id === "eval-person-07")!;
    const claims = { workspaceId: actor.workspaceId, userId: actor.id, name: actor.name };
    const repo = new EvalRepo(corpus);
    const store = await ingestCorpus(corpus, claims);
    const result = await askV2Question({
      repo,
      store,
      claims,
      question: "When is Globex CRM due and why is it blocked?",
      now: Date.parse("2026-12-01T12:00:00Z"),
    });
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") throw new Error("expected answer");
    // Must contain both the go-live date and the blocked reason, not just one
    expect(result.answer).toContain("2026-11-22");
    expect(result.answer).toContain("vendor contract unsigned");
  });

  it("preserves history + approver via follow-up", async () => {
    resetContexts();
    const actor = corpus.people.find((p) => p.workspaceId === "ws-eval-02")!;
    const claims = { workspaceId: actor.workspaceId, userId: actor.id, name: actor.name };
    const repo = new EvalRepo(corpus);
    const store = await ingestCorpus(corpus, claims);
    // First turn seeds change context
    const first = await askV2Question({
      repo,
      store,
      claims,
      question: "What changed for Globex CRM?",
      now: Date.parse("2026-12-01T12:00:00Z"),
    });
    expect(first.kind).toBe("answer");
    if (first.kind !== "answer") throw new Error("expected first answer");
    expect(first.answer).toContain("became");
    // Follow-up asks who approved that change
    const second = await askV2Question({
      repo,
      store,
      claims,
      question: "Who approved that change?",
      priorTurns: ["What changed for Globex CRM?"],
      now: Date.parse("2026-12-01T12:00:00Z"),
    });
    expect(second.kind).toBe("answer");
    if (second.kind !== "answer") throw new Error("expected second answer");
    expect(second.answer).toMatch(/approved by/);
  });
});

describe("intent completeness: demonstrably unsolicited extras are controlled", () => {
  it("drops model-hallucinated history outside requested count+owner while keeping owners+count", async () => {
    resetContexts();
    const actor = corpus.people.find((p) => p.id === "eval-person-07")!;
    const claims = { workspaceId: actor.workspaceId, userId: actor.id, name: actor.name };
    const repo = new EvalRepo(corpus);
    const store = await ingestCorpus(corpus, claims);
    // Question is strictly count+owner; model tries to inject history_change approvedChange
    const result = await askV2Question({
      repo,
      store,
      claims,
      question: "Who owns the open work on Globex CRM and how many open tasks are there?",
      asOf: "2026-12-01",
      llm: {
        extractMeeting: async () => ({}),
        answer: async () => ({}),
        plan: async () => ({ intents: ["count", "owner_lookup"], operations: ["structured_current"], entities: [], limit: 50 }),
        answerV2: async () => ({
          assertions: [
            { kind: "count", subjectKind: "project", subjectId: to("eval-project-05"), value: 3, evidence: [{ sourceType: "project", sourceId: to("eval-project-05"), revision: 1 }] },
            { kind: "owner", subjectKind: "task", subjectId: to("eval-task-13"), ownerId: "eval-person-07", evidence: [{ sourceType: "task", sourceId: to("eval-task-13"), revision: 1 }] },
            { kind: "owner", subjectKind: "task", subjectId: to("eval-task-14"), ownerId: "eval-person-08", evidence: [{ sourceType: "task", sourceId: to("eval-task-14"), revision: 1 }] },
            // Unsolicited extra: history not requested in this question
            { kind: "approvedChange", subjectKind: "milestone", subjectId: to("eval-milestone-05"), changeId: to("eval-change-05"), before: "2026-11-01", after: "2026-11-22", evidence: [{ sourceType: "change", sourceId: to("eval-change-05"), revision: 2 }, { sourceType: "milestone", sourceId: to("eval-milestone-05"), revision: 1 }] },
          ],
        }),
      },
    });
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") throw new Error("expected answer");
    expect(result.answer).toContain("3 open tasks");
    expect(result.answer).toContain("owned by");
    // The unsolicited history claim must not appear when the question did not ask for history
    expect(result.answer).not.toContain("became");
  });

  it("preserves deterministic completeness when model outside-family is dropped", async () => {
    resetContexts();
    const actor = corpus.people.find((p) => p.id === "eval-person-07")!;
    const claims = { workspaceId: actor.workspaceId, userId: actor.id, name: actor.name };
    const repo = new EvalRepo(corpus);
    const store = await ingestCorpus(corpus, claims);
    // Even when model provides only partial owners plus unsolicited extra, deterministic fills remaining owners and extra is still dropped
    const result = await askV2Question({
      repo,
      store,
      claims,
      question: "How many open tasks does Globex CRM have, and who is handling the work?",
      asOf: "2026-12-01",
      llm: {
        extractMeeting: async () => ({}),
        answer: async () => ({}),
        plan: async () => ({ intents: ["count", "owner_lookup"], operations: ["structured_current"], entities: [], limit: 50 }),
        answerV2: async () => ({
          assertions: [
            { kind: "count", subjectKind: "project", subjectId: to("eval-project-05"), value: 3, evidence: [{ sourceType: "project", sourceId: to("eval-project-05"), revision: 1 }] },
            { kind: "approvedChange", subjectKind: "milestone", subjectId: to("eval-milestone-05"), changeId: to("eval-change-05"), before: "2026-11-01", after: "2026-11-22", evidence: [{ sourceType: "change", sourceId: to("eval-change-05"), revision: 2 }] },
          ],
        }),
      },
    });
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") throw new Error("expected answer");
    expect(result.answer).toContain("3 open tasks");
    // Owner paraphrase must still be present via deterministic fallback, not lost to filtering
    expect(result.answer).toContain("owned by");
    expect(result.answer).not.toContain("became");
  });
});
