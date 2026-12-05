import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { AskPlan } from "@office/shared";
import { buildCorpus } from "../../eval/corpus.js";
import { EvalRepo, toUuid } from "../../eval/repo.js";
import { askV2Question } from "./pipeline.js";
import { resolvePlan } from "./plan.js";

const liveAnalysis = JSON.parse(readFileSync(new URL("../../../../../docs/benchmarks/v2/meta-live-analysis.json", import.meta.url), "utf8")) as Array<{
  id: number;
  plans: Array<{ valid: boolean; intents: string[] }>;
}>;

const corpus = buildCorpus();
const to = (id: string) => toUuid(id);
const llmWith = (assertions: unknown[]) => ({
  extractMeeting: async () => ({}),
  answer: async () => ({}),
  answerV2: async () => structuredClone({ assertions }),
});

describe("live alignment: planner vocabulary", () => {
  it("rejects old free-form intents that previously mapped to nothing", () => {
    // Live case 2: "A comparison of milestone timing" was schema-valid but executed as empty
    const oldPlan = {
      intents: ["A comparison of milestone timing"],
      operations: ["structured_current"],
      entities: [{ kind: "project", id: to("eval-project-01") }],
      limit: 10,
    };
    expect(AskPlan.safeParse(oldPlan).success).toBe(false);

    const oldPlan2 = {
      intents: ["get milestone", "get owners", "get open task count"],
      operations: ["structured_current"],
      entities: [{ kind: "project", id: to("eval-project-05") }],
      limit: 10,
    };
    expect(AskPlan.safeParse(oldPlan2).success).toBe(false);

    // Nine of ten live plans had no recognized intents; strict schema now rejects them
    const invalidCount = liveAnalysis.filter((c) => c.plans.length > 0 && c.plans[0]!.intents.length === 0).length;
    // At least 5 of the live cases were empty-intent after mapping
    expect(invalidCount).toBeGreaterThanOrEqual(5);
  });

  it("accepts a schema-compliant equivalent and executes comparison", async () => {
    const valid = AskPlan.safeParse({
      intents: ["comparison", "project_status"],
      operations: ["structured_current"],
      entities: [{ kind: "project", id: to("eval-project-01") }],
      limit: 10,
    });
    expect(valid.success).toBe(true);
    if (!valid.success) throw new Error("expected valid");
    const resolved = resolvePlan(valid.data);
    expect(resolved.intents).toEqual(expect.arrayContaining(["comparison", "project_status"]));
    expect(resolved.operations).toContain("structured_current");

    const repo = new EvalRepo(corpus);
    const actor = corpus.people.find((p) => p.workspaceId === "ws-eval-01")!;
    const claims = { workspaceId: actor.workspaceId, userId: actor.id, name: actor.name };
    const result = await askV2Question({
      repo,
      claims,
      question: "Compare Acme Payments Integration and Acme Billing Portal status",
      llm: {
        extractMeeting: async () => ({}),
        answer: async () => ({}),
        plan: async () => valid.data,
        answerV2: async () => ({ assertions: [] }),
      },
      asOf: "2026-12-01",
    });
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") throw new Error("expected answer");
    expect(result.answer).toContain("Acme Payments Integration");
    expect(result.answer).toContain("Acme Billing Portal");
  });
});

describe("live alignment: grounded rendering fixes", () => {
  it("adopts a milestone-only date citation with authoritative project evidence", async () => {
    const repo = new EvalRepo(corpus);
    const actor = corpus.people.find((p) => p.workspaceId === "ws-eval-01")!;
    const claims = { workspaceId: actor.workspaceId, userId: actor.id, name: actor.name };
    // Live case: date cited only milestone, but deterministic rendering adds project name.
    // Before fix this was rejected by lexical support; now server augments project.
    const milestoneId = to("eval-milestone-01");
    const adopted = await askV2Question({
      repo,
      claims,
      question: "What is the status of Acme Payments Integration?",
      asOf: "2026-12-01",
      llm: llmWith([
        { kind: "date", subjectKind: "milestone", subjectId: milestoneId, value: "2026-11-22", evidence: [{ sourceType: "milestone", sourceId: milestoneId, revision: 1 }] },
      ]),
    });
    expect(adopted.kind).toBe("answer");
    if (adopted.kind !== "answer") throw new Error("expected adopted");
    expect(adopted.answer).toContain("Acme Payments Integration Go-live is 2026-11-22");
    const dateClaim = adopted.claims.find((c) => c.text.includes("2026-11-22"));
    expect(dateClaim).toBeDefined();
    // Augmented evidence must include both milestone and project
    expect(dateClaim!.evidence.map((e) => e.sourceType)).toEqual(expect.arrayContaining(["milestone", "project"]));
    expect(dateClaim!.evidence.find((e) => e.sourceType === "project")?.sourceId).toBe(to("eval-project-01"));
  });

  it("adopts a task-only count citation via task/project relationship", async () => {
    const repo = new EvalRepo(corpus);
    const claims = { workspaceId: "ws-eval-02", userId: "eval-person-07", name: "Tom" };
    const projectId = to("eval-project-05");
    // Live count had only tasks, no project — now verified via taskProject map and project added
    const adopted = await askV2Question({
      repo,
      claims,
      question: "How many open tasks does Globex CRM have?",
      asOf: "2026-12-01",
      llm: llmWith([
        {
          kind: "count",
          subjectKind: "project",
          subjectId: projectId,
          value: 3,
          evidence: [
            { sourceType: "task", sourceId: to("eval-task-13"), revision: 1 },
            { sourceType: "task", sourceId: to("eval-task-14"), revision: 1 },
            { sourceType: "task", sourceId: to("eval-task-15"), revision: 1 },
          ],
        },
      ]),
    });
    expect(adopted.kind).toBe("answer");
    if (adopted.kind !== "answer") throw new Error("expected adopted");
    expect(adopted.answer).toContain("has 3 open tasks");
    const countClaim = adopted.claims.find((c) => c.text.includes("has 3 open tasks"));
    expect(countClaim).toBeDefined();
    expect(countClaim!.evidence.map((e) => e.sourceType)).toEqual(expect.arrayContaining(["project"]));
  });
});

describe("live alignment: per-assertion preservation", () => {
  it("keeps a valid approvedChange when an extra date assertion is unsupported", async () => {
    const repo = new EvalRepo(corpus);
    const claims = { workspaceId: "ws-eval-02", userId: "eval-person-07", name: "Tom" };
    const milestoneId = to("eval-milestone-05");
    const changeId = to("eval-change-05");
    // Live case 5: approvedChange valid + date with missing project previously discarded whole set
    const result = await askV2Question({
      repo,
      claims,
      question: "What changed for Globex CRM?",
      asOf: "2026-12-01",
      llm: llmWith([
        { kind: "approvedChange", subjectKind: "milestone", subjectId: milestoneId, changeId, before: "2026-11-01", after: "2026-11-22", evidence: [{ sourceType: "change", sourceId: changeId, revision: 2 }, { sourceType: "milestone", sourceId: milestoneId, revision: 1 }] },
        // Invalid date: wrong value, will be filtered
        { kind: "date", subjectKind: "milestone", subjectId: milestoneId, value: "2099-01-01", evidence: [{ sourceType: "milestone", sourceId: milestoneId, revision: 1 }] },
      ]),
    });
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") throw new Error("expected answer");
    // Valid approvedChange must still be adopted despite the bad extra assertion
    expect(result.answer).toContain("Go-live changed: 2026-11-01 became 2026-11-22");
    expect(result.answer).not.toContain("2099-01-01");
  });

  it("does not adopt unsupported text while preserving completeness", async () => {
    const repo = new EvalRepo(corpus);
    const claims = { workspaceId: "ws-eval-01", userId: corpus.people[0]!.id, name: corpus.people[0]!.name };
    const baseline = await askV2Question({ repo, claims, question: "What is the status of Acme Payments Integration?", asOf: "2026-12-01" });
    expect(baseline.kind).toBe("answer");
    const withExtra = await askV2Question({
      repo,
      claims,
      question: "What is the status of Acme Payments Integration?",
      asOf: "2026-12-01",
      llm: llmWith([
        { kind: "date", subjectKind: "milestone", subjectId: to("eval-milestone-01"), value: "2026-11-22", evidence: [{ sourceType: "milestone", sourceId: to("eval-milestone-01"), revision: 1 }] },
        // Unsupported owner with wrong ownerId
        { kind: "owner", subjectKind: "task", subjectId: to("eval-task-01"), ownerId: "eval-person-99", evidence: [{ sourceType: "task", sourceId: to("eval-task-01"), revision: 1 }] },
      ]),
    });
    if (withExtra.kind !== "answer") throw new Error("expected answer");
    expect(withExtra.answer).toContain("Go-live is 2026-11-22");
    expect(withExtra.answer).not.toContain("eval-person-99");
  });
});

describe("live alignment: names over IDs", () => {
  it("renders owner names with authorized evidence", async () => {
    const repo = new EvalRepo(corpus);
    const claims = { workspaceId: "ws-eval-02", userId: "eval-person-07", name: "Tom" };
    const result = await askV2Question({
      repo,
      claims,
      question: "Who owns Globex CRM task 1?",
      asOf: "2026-12-01",
      llm: llmWith([
        { kind: "owner", subjectKind: "task", subjectId: to("eval-task-13"), ownerId: "eval-person-07", evidence: [{ sourceType: "task", sourceId: to("eval-task-13"), revision: 1 }] },
      ]),
    });
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") throw new Error("expected answer");
    expect(result.answer).toContain("Tom Alvarez");
    expect(result.answer).not.toContain("eval-person-07");
  });
});

describe("live alignment: negative cases", () => {
  it("rejects a foreign subject not in workspace", async () => {
    const repo = new EvalRepo(corpus);
    const claims = { workspaceId: "ws-eval-01", userId: corpus.people.find((p) => p.workspaceId === "ws-eval-01")!.id, name: "x" };
    const baseline = await askV2Question({ repo, claims, question: "What is the status of Acme Payments Integration?", asOf: "2026-12-01" });
    const foreign = await askV2Question({
      repo,
      claims,
      question: "What is the status of Acme Payments Integration?",
      asOf: "2026-12-01",
      llm: llmWith([
        { kind: "date", subjectKind: "milestone", subjectId: to("eval-milestone-05"), value: "2026-11-22", evidence: [{ sourceType: "milestone", sourceId: to("eval-milestone-05"), revision: 1 }] },
      ]),
    });
    expect(foreign.kind).toBe("answer");
    if (foreign.kind !== "answer") throw new Error("expected answer");
    // Foreign milestone should not be adopted; fallback retained
    if (baseline.kind === "answer" && foreign.kind === "answer") {
      expect(foreign.answer).toBe(baseline.answer);
    }
  });

  it("rejects wrong revision", async () => {
    const repo = new EvalRepo(corpus);
    const claims = { workspaceId: "ws-eval-01", userId: corpus.people[0]!.id, name: corpus.people[0]!.name };
    const baseline = await askV2Question({ repo, claims, question: "What is the status of Acme Payments Integration?", asOf: "2026-12-01" });
    const badRev = await askV2Question({
      repo,
      claims,
      question: "What is the status of Acme Payments Integration?",
      asOf: "2026-12-01",
      llm: llmWith([
        { kind: "date", subjectKind: "milestone", subjectId: to("eval-milestone-01"), value: "2026-11-22", evidence: [{ sourceType: "milestone", sourceId: to("eval-milestone-01"), revision: 99 }] },
      ]),
    });
    expect(badRev.kind).toBe("answer");
    if (baseline.kind === "answer" && badRev.kind === "answer") {
      expect(badRev.answer).toBe(baseline.answer);
    }
  });

  it("rejects pending change presented as approved", async () => {
    const repo = new EvalRepo(corpus);
    const claims = { workspaceId: "ws-eval-01", userId: corpus.people[0]!.id, name: corpus.people[0]!.name };
    const pending = corpus.changes.find((c) => c.projectId === "eval-project-01" && c.status === "pending")!;
    const result = await askV2Question({
      repo,
      claims,
      question: "What changed for Acme Payments Integration?",
      asOf: "2026-12-01",
      llm: llmWith([
        { kind: "approvedChange", subjectKind: "milestone", subjectId: to("eval-milestone-01"), changeId: to(pending.id), before: pending.before, after: pending.after, evidence: [{ sourceType: "change", sourceId: to(pending.id), revision: 2 }] },
      ]),
    });
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") throw new Error("expected answer");
    // Pending should not produce approvedChange text
    expect(result.answer).not.toContain(pending.after);
  });

  it("keeps deterministic comparison when model assertions are incomplete", async () => {
    const repo = new EvalRepo(corpus);
    const claims = { workspaceId: "ws-eval-01", userId: corpus.people[0]!.id, name: corpus.people[0]!.name };
    const baseline = await askV2Question({ repo, claims, question: "Compare Acme Payments Integration and Acme Billing Portal status", asOf: "2026-12-01" });
    expect(baseline.kind).toBe("answer");
    const incomplete = await askV2Question({
      repo,
      claims,
      question: "Compare Acme Payments Integration and Acme Billing Portal status",
      asOf: "2026-12-01",
      llm: llmWith([
        { kind: "date", subjectKind: "milestone", subjectId: to("eval-milestone-01"), value: "2026-11-22", evidence: [{ sourceType: "milestone", sourceId: to("eval-milestone-01"), revision: 1 }] },
      ]),
    });
    expect(incomplete.kind).toBe("answer");
    if (baseline.kind === "answer" && incomplete.kind === "answer") {
      expect(incomplete.answer).toBe(baseline.answer);
      expect(incomplete.claims).toEqual(baseline.claims);
    }
  });
});
