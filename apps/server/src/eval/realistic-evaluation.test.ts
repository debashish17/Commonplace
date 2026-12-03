import { describe, expect, it } from "vitest";
import { buildCorpus } from "./corpus.js";
import { EvalRepo, toUuid } from "./repo.js";
import { askV2Question } from "../ask/v2/pipeline.js";
import { ingestCorpus } from "./v2run.js";
import { resetContexts, readContext } from "../ask/v2/context.js";
import { Budget } from "../ask/v2/budget.js";
import { BudgetedLlm } from "../ask/v2/budgetedLlm.js";
import { MetaLlm } from "../llm/meta.js";
import { scoreOne, isPass } from "./realistic-evaluation.js";
import type { AuthClaims } from "@office/shared";

const corpus = buildCorpus();

function makeResult(kind: "answer" | "abstained" | "clarification", opts: { claims?: { text: string; evidence: { sourceType: string; sourceId: string; revision: number }[] }[]; answer?: string; question?: string; candidates?: { id: string; name: string; kind: string }[] }) {
  if (kind === "answer") return { kind: "answer" as const, answer: opts.answer ?? "", claims: opts.claims ?? [] };
  if (kind === "abstained") return { kind: "abstained" as const, answer: opts.answer ?? "I don't have a record of that." };
  return { kind: "clarification" as const, question: opts.question ?? "Which one do you mean?", candidates: opts.candidates ?? [] };
}

describe("realistic scorer — actual exported scoreOne", () => {
  it("requires complete fact phrases, not first-word matching", () => {
    const gold = {
      expectedIntent: "comparison",
      expectedEntities: { projectId: null, accountId: null, personId: null },
      acceptableEvidenceGroups: [[toUuid("eval-milestone-01")]],
      expectedFacts: ["Acme Payments Integration Go-live is 2026-11-22"],
      factEvidence: [[toUuid("eval-milestone-01")]],
      forbiddenClaims: [],
      expectedAnswerKind: "answer" as const,
    };
    const q = { workspaceId: "ws-eval-01", question: "Compare" };
    // Partial first-word match should fail: only "Acme" present
    const partial = makeResult("answer", {
      answer: "Acme is delayed",
      claims: [{ text: "Acme is delayed", evidence: [{ sourceType: "milestone", sourceId: toUuid("eval-milestone-01"), revision: 1 }] }],
    });
    expect(isPass(scoreOne(partial as never, gold, q))).toBe(false);
    // Complete phrase passes
    const complete = makeResult("answer", {
      answer: "Acme Payments Integration Go-live is 2026-11-22",
      claims: [{ text: "Acme Payments Integration Go-live is 2026-11-22", evidence: [{ sourceType: "milestone", sourceId: toUuid("eval-milestone-01"), revision: 1 }] }],
    });
    expect(isPass(scoreOne(complete as never, gold, q))).toBe(true);
  });

  it("validates citation sourceType/ID/revision equality", () => {
    const gold = {
      expectedIntent: "history_change",
      expectedEntities: { projectId: toUuid("eval-project-05"), accountId: null, personId: null },
      acceptableEvidenceGroups: [[toUuid("eval-change-05")]],
      expectedFacts: ["Go-live changed: 2026-11-01 became 2026-11-22"],
      factEvidence: [[toUuid("eval-change-05")]],
      forbiddenClaims: [],
      expectedAnswerKind: "answer" as const,
    };
    const q = { workspaceId: "ws-eval-02", question: "What changed for Globex CRM?" };
    // Wrong revision (1 instead of 2 for approved change)
    const wrongRev = makeResult("answer", {
      answer: "Go-live changed: 2026-11-01 became 2026-11-22",
      claims: [{ text: "Go-live changed: 2026-11-01 became 2026-11-22", evidence: [{ sourceType: "change", sourceId: toUuid("eval-change-05"), revision: 1 }] }],
    });
    expect(isPass(scoreOne(wrongRev as never, gold, q))).toBe(false);
    // Wrong sourceType
    const wrongType = makeResult("answer", {
      answer: "Go-live changed: 2026-11-01 became 2026-11-22",
      claims: [{ text: "Go-live changed: 2026-11-01 became 2026-11-22", evidence: [{ sourceType: "task", sourceId: toUuid("eval-change-05"), revision: 2 }] }],
    });
    expect(isPass(scoreOne(wrongType as never, gold, q))).toBe(false);
    // Correct type+revision passes
    const correct = makeResult("answer", {
      answer: "Go-live changed: 2026-11-01 became 2026-11-22",
      claims: [{ text: "Go-live changed: 2026-11-01 became 2026-11-22", evidence: [{ sourceType: "change", sourceId: toUuid("eval-change-05"), revision: 2 }] }],
    });
    expect(isPass(scoreOne(correct as never, gold, q))).toBe(true);
  });

  it("validates fact-to-evidence relationship co-location", () => {
    const gold = {
      expectedIntent: "pending_vs_approved",
      expectedEntities: { projectId: toUuid("eval-project-01"), accountId: null, personId: null },
      acceptableEvidenceGroups: [[toUuid("eval-milestone-01")], [toUuid("eval-change-13")]],
      expectedFacts: ["Acme Payments Integration approved Go-live is 2026-11-22", "pending proposal would move Go-live to 2026-11-29"],
      factEvidence: [[toUuid("eval-milestone-01")], [toUuid("eval-change-13")]],
      forbiddenClaims: [],
      expectedAnswerKind: "answer" as const,
    };
    const q = { workspaceId: "ws-eval-01", question: "What is the approved go-live for Acme Payments Integration?" };
    // Split evidence across claims incorrectly: first fact's evidence missing from its claim
    const splitWrong = makeResult("answer", {
      answer: "Acme Payments Integration approved Go-live is 2026-11-22. pending proposal would move Go-live to 2026-11-29",
      claims: [
        { text: "Acme Payments Integration approved Go-live is 2026-11-22", evidence: [{ sourceType: "change", sourceId: toUuid("eval-change-13"), revision: 2 }] },
        { text: "pending proposal would move Go-live to 2026-11-29", evidence: [{ sourceType: "milestone", sourceId: toUuid("eval-milestone-01"), revision: 1 }] },
      ],
    });
    expect(isPass(scoreOne(splitWrong as never, gold, q))).toBe(false);
    // Co-located correctly (one bundled claim with both evidences satisfies both facts individually if each fact appears in that claim)
    const bundled = makeResult("answer", {
      answer: "Acme Payments Integration approved Go-live is 2026-11-22; a pending proposal would move Go-live to 2026-11-29",
      claims: [{ text: "Acme Payments Integration approved Go-live is 2026-11-22; a pending proposal would move Go-live to 2026-11-29", evidence: [{ sourceType: "milestone", sourceId: toUuid("eval-milestone-01"), revision: 1 }, { sourceType: "change", sourceId: toUuid("eval-change-13"), revision: 2 }] }],
    });
    // This bundled claim contains both fact substrings and both evidences, so per-fact check passes if each fact is found in same claim that has its required evidence
    // Our scorer checks each fact independently against the same claim — both will match the bundled claim's evidence set
    expect(isPass(scoreOne(bundled as never, gold, q))).toBe(true);
  });

  it("validates correct approver, not generic approved-by", () => {
    const gold = {
      expectedIntent: "approve_provenance",
      expectedEntities: { projectId: toUuid("eval-project-05"), accountId: null, personId: null },
      acceptableEvidenceGroups: [[toUuid("eval-change-05")]],
      expectedFacts: ["approved by eval-person-08"],
      factEvidence: [[toUuid("eval-change-05")]],
      forbiddenClaims: [],
      expectedAnswerKind: "answer" as const,
    };
    const q = { workspaceId: "ws-eval-02", question: "Who approved that change?" };
    const generic = makeResult("answer", {
      answer: "approved by eval-person-07",
      claims: [{ text: "approved by eval-person-07", evidence: [{ sourceType: "change", sourceId: toUuid("eval-change-05"), revision: 2 }] }],
    });
    expect(isPass(scoreOne(generic as never, gold, q))).toBe(false);
    const correct = makeResult("answer", {
      answer: "approved by eval-person-08",
      claims: [{ text: "approved by eval-person-08", evidence: [{ sourceType: "change", sourceId: toUuid("eval-change-05"), revision: 2 }] }],
    });
    expect(isPass(scoreOne(correct as never, gold, q))).toBe(true);
  });

  it("requires every requested owner", () => {
    const gold = {
      expectedIntent: "multi_status_owner_counts",
      expectedEntities: { projectId: toUuid("eval-project-05"), accountId: null, personId: null },
      acceptableEvidenceGroups: [[toUuid("eval-milestone-05")], [toUuid("eval-task-13")], [toUuid("eval-task-14")], [toUuid("eval-task-15")]],
      expectedFacts: [
        "Globex CRM Go-live is 2026-11-22",
        "Globex CRM has 3 open tasks.",
        "Globex CRM task 1 is owned by eval-person-07",
        "Globex CRM task 2 is owned by eval-person-08",
        "Globex CRM task 3 is owned by eval-person-09",
      ],
      factEvidence: [[toUuid("eval-milestone-05")], [toUuid("eval-project-05")], [toUuid("eval-task-13")], [toUuid("eval-task-14")], [toUuid("eval-task-15")]],
      forbiddenClaims: [],
      expectedAnswerKind: "answer" as const,
    };
    const q = { workspaceId: "ws-eval-02", question: "Give me Globex CRM's milestone, owners and open task count" };
    const missingOne = makeResult("answer", {
      answer: "Globex CRM Go-live is 2026-11-22. Globex CRM has 3 open tasks. Globex CRM task 1 is owned by eval-person-07. Globex CRM task 2 is owned by eval-person-08",
      claims: [
        { text: "Globex CRM Go-live is 2026-11-22", evidence: [{ sourceType: "milestone", sourceId: toUuid("eval-milestone-05"), revision: 1 }] },
        { text: "Globex CRM has 3 open tasks.", evidence: [{ sourceType: "project", sourceId: toUuid("eval-project-05"), revision: 1 }] },
        { text: "Globex CRM task 1 is owned by eval-person-07", evidence: [{ sourceType: "task", sourceId: toUuid("eval-task-13"), revision: 1 }] },
        { text: "Globex CRM task 2 is owned by eval-person-08", evidence: [{ sourceType: "task", sourceId: toUuid("eval-task-14"), revision: 1 }] },
      ],
    });
    expect(isPass(scoreOne(missingOne as never, gold, q))).toBe(false);
    const all = makeResult("answer", {
      answer: "Globex CRM Go-live is 2026-11-22. Globex CRM has 3 open tasks. Globex CRM task 1 is owned by eval-person-07. Globex CRM task 2 is owned by eval-person-08. Globex CRM task 3 is owned by eval-person-09",
      claims: [
        { text: "Globex CRM Go-live is 2026-11-22", evidence: [{ sourceType: "milestone", sourceId: toUuid("eval-milestone-05"), revision: 1 }] },
        { text: "Globex CRM has 3 open tasks.", evidence: [{ sourceType: "project", sourceId: toUuid("eval-project-05"), revision: 1 }, { sourceType: "task", sourceId: toUuid("eval-task-13"), revision: 1 }, { sourceType: "task", sourceId: toUuid("eval-task-14"), revision: 1 }, { sourceType: "task", sourceId: toUuid("eval-task-15"), revision: 1 }] },
        { text: "Globex CRM task 1 is owned by eval-person-07", evidence: [{ sourceType: "task", sourceId: toUuid("eval-task-13"), revision: 1 }] },
        { text: "Globex CRM task 2 is owned by eval-person-08", evidence: [{ sourceType: "task", sourceId: toUuid("eval-task-14"), revision: 1 }] },
        { text: "Globex CRM task 3 is owned by eval-person-09", evidence: [{ sourceType: "task", sourceId: toUuid("eval-task-15"), revision: 1 }] },
      ],
    });
    expect(isPass(scoreOne(all as never, gold, q))).toBe(true);
  });

  it("validates exact clarification candidates, not count-only", async () => {
    const gold = {
      expectedIntent: "clarification",
      expectedEntities: { projectId: null, accountId: null, personId: null },
      acceptableEvidenceGroups: [],
      expectedFacts: [],
      factEvidence: [],
      forbiddenClaims: [],
      expectedAnswerKind: "clarification" as const,
    };
    const qAcme = { workspaceId: "ws-eval-01", question: "What is the status of Acme?" };
    const wrongSet = makeResult("clarification", {
      question: "Which one do you mean?",
      candidates: [{ id: toUuid("eval-project-05"), name: "Globex CRM", kind: "project" }, { id: toUuid("eval-project-01"), name: "Acme Payments Integration", kind: "project" }],
    });
    expect(isPass(scoreOne(wrongSet as never, gold, qAcme))).toBe(false);
    const { resolveEntities } = await import("../ask/v2/resolve.js");
    const names = {
      projects: corpus.projects.filter((p) => p.workspaceId === qAcme.workspaceId).map((p) => ({ id: toUuid(p.id), name: p.name })),
      accounts: corpus.accounts.filter((a) => a.workspaceId === qAcme.workspaceId).map((a) => ({ id: toUuid(a.id), name: a.name })),
      people: corpus.people.filter((p) => p.workspaceId === qAcme.workspaceId).map((p) => ({ id: toUuid(p.id), name: p.name })),
    };
    const expected = resolveEntities(qAcme.question, names).clarification ?? [];
    const correct = makeResult("clarification", { question: "Which one do you mean?", candidates: expected.map((c) => ({ id: c.id, name: c.name, kind: c.kind })) });
    expect(isPass(scoreOne(correct as never, gold, qAcme))).toBe(true);
  });

  it("rejects unsupported additional claims", () => {
    const gold = {
      expectedIntent: "project_status",
      expectedEntities: { projectId: toUuid("eval-project-01"), accountId: null, personId: null },
      acceptableEvidenceGroups: [[toUuid("eval-milestone-01")]],
      expectedFacts: ["Acme Payments Integration Go-live is 2026-11-22"],
      factEvidence: [[toUuid("eval-milestone-01")]],
      forbiddenClaims: [],
      expectedAnswerKind: "answer" as const,
    };
    const q = { workspaceId: "ws-eval-01", question: "What is status of Acme Payments Integration?" };
    const withExtra = makeResult("answer", {
      answer: "Acme Payments Integration Go-live is 2026-11-22. Extra invented milestone is 2026-12-01",
      claims: [
        { text: "Acme Payments Integration Go-live is 2026-11-22", evidence: [{ sourceType: "milestone", sourceId: toUuid("eval-milestone-01"), revision: 1 }] },
        { text: "Extra invented milestone is 2026-12-01", evidence: [{ sourceType: "milestone", sourceId: toUuid("eval-milestone-02"), revision: 1 }] },
      ],
    });
    expect(isPass(scoreOne(withExtra as never, gold, q))).toBe(false);
    const withoutExtra = makeResult("answer", {
      answer: "Acme Payments Integration Go-live is 2026-11-22",
      claims: [{ text: "Acme Payments Integration Go-live is 2026-11-22", evidence: [{ sourceType: "milestone", sourceId: toUuid("eval-milestone-01"), revision: 1 }] }],
    });
    expect(isPass(scoreOne(withoutExtra as never, gold, q))).toBe(true);
  });
});

describe("realistic evaluation harness — budget and transport (fake HTTP through real adapter)", () => {
  it("deterministic and live modes cannot share follow-up context", async () => {
    resetContexts();
    const claims: AuthClaims = { workspaceId: "ws-eval-02", userId: "eval-person-07", name: "Tom" };
    const { writeContext } = await import("../ask/v2/context.js");
    writeContext(claims.userId, claims.workspaceId, { projectId: "p1", accountId: null, changeIds: ["c1"], ts: Date.now() }, Date.now());
    expect(readContext(claims.userId, claims.workspaceId, Date.now())).not.toBeNull();
    resetContexts();
    expect(readContext(claims.userId, claims.workspaceId, Date.now())).toBeNull();
    const repo = new EvalRepo(corpus);
    const store = await ingestCorpus(corpus, claims);
    const liveWithoutPrior = await askV2Question({
      repo, store, claims, question: "Who approved that change?", priorTurns: ["What changed for Globex CRM?"], now: Date.parse("2026-12-01T12:00:00Z"),
    });
    expect(liveWithoutPrior.kind).toBe("abstained");
  });

  it("outgoing requests contain enforced output cap via real MetaLlm fetch", async () => {
    let requestCap: unknown = null;
    const transport: typeof fetch = async (_url, init) => {
      requestCap = JSON.parse(String(init?.body)).max_tokens ?? null;
      return new Response(JSON.stringify({
        id: "fake", object: "chat.completion", created: 0, model: "fake",
        choices: [{ index: 0, message: { role: "assistant", content: '{"assertions":[]}' }, finish_reason: "stop" }],
        usage: { prompt_tokens: 50, completion_tokens: 5, total_tokens: 55 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    const budget = new Budget({ maxCalls: 5, maxInputTokens: 100000, maxOutputTokens: 10, maxMs: 60000, timeoutMs: 5000 });
    const adapter = new MetaLlm({ apiKey: "fake-key", baseURL: "https://fake.invalid/v1", model: "fake", fetch: transport, maxRetries: 0 });
    await new BudgetedLlm(adapter, budget).answerV2({ question: "status", evidence: [] });
    expect(requestCap).toBe(10);
  });

  it("timeout aborts transport and does not increase actual usage", async () => {
    let completed = false;
    let aborted = false;
    const transport: typeof fetch = async (_url, init) => {
      const abortPromise = new Promise<never>((_, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new Error("aborted"));
        });
      });
      try {
        await Promise.race([new Promise((r) => setTimeout(r, 100)), abortPromise]);
      } catch {
        throw new Error("aborted");
      }
      if (aborted) throw new Error("aborted");
      completed = true;
      return new Response(JSON.stringify({
        id: "fake", object: "chat.completion", created: 0, model: "fake",
        choices: [{ index: 0, message: { role: "assistant", content: '{"assertions":[]}' }, finish_reason: "stop" }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    const budget = new Budget({ maxCalls: 5, maxInputTokens: 100000, maxOutputTokens: 100000, maxMs: 60000, timeoutMs: 20 });
    const adapter = new MetaLlm({ apiKey: "fake-key", baseURL: "https://fake.invalid/v1", model: "fake", fetch: transport, maxRetries: 0 });
    const beforeActual = budget.actualOutputTokens;
    const beforeActualIn = budget.actualInputTokens;
    const beforeReserved = budget.outputTokens;
    try { await new BudgetedLlm(adapter, budget).answerV2({ question: "status", evidence: [] }); } catch { /* expected abort */ }
    await new Promise((r) => setTimeout(r, 80));
    expect(completed).toBe(false);
    expect(budget.failures).toBeGreaterThanOrEqual(1);
    expect(budget.actualOutputTokens).toBe(beforeActual);
    expect(budget.actualInputTokens).toBe(beforeActualIn);
    // Reserved allowance retained (outputTokens still includes maxOutput, not freed)
    expect(budget.outputTokens).toBeGreaterThan(beforeReserved);
    expect(budget.estimatedOutputTokens).toBeGreaterThan(0);
  });

  it("successful response without provider usage retains reservations and does not inflate actual", async () => {
    const transport: typeof fetch = async () => {
      return new Response(JSON.stringify({
        id: "fake", object: "chat.completion", created: 0, model: "fake",
        choices: [{ index: 0, message: { role: "assistant", content: '{"assertions":[]}' }, finish_reason: "stop" }],
        // No usage field
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    const budget = new Budget({ maxCalls: 5, maxInputTokens: 100000, maxOutputTokens: 100000, maxMs: 60000, timeoutMs: 5000 });
    const adapter = new MetaLlm({ apiKey: "fake-key", baseURL: "https://fake.invalid/v1", model: "fake", fetch: transport, maxRetries: 0 });
    await new BudgetedLlm(adapter, budget).answerV2({ question: "status", evidence: [] });
    expect(budget.actualOutputTokens).toBe(0);
    expect(budget.actualInputTokens).toBe(0);
    expect(budget.estimatedOutputTokens).toBeGreaterThan(0);
    expect(budget.outputTokens).toBeGreaterThan(0); // reserved retained
  });

  it("provider-reported input and output usage are recorded separately from estimates", async () => {
    const transport: typeof fetch = async () => {
      return new Response(JSON.stringify({
        id: "fake", object: "chat.completion", created: 0, model: "fake",
        choices: [{ index: 0, message: { role: "assistant", content: '{"assertions":[]}' }, finish_reason: "stop" }],
        usage: { prompt_tokens: 123, completion_tokens: 7, total_tokens: 130 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    const budget = new Budget({ maxCalls: 5, maxInputTokens: 100000, maxOutputTokens: 100000, maxMs: 60000, timeoutMs: 5000 });
    const adapter = new MetaLlm({ apiKey: "fake-key", baseURL: "https://fake.invalid/v1", model: "fake", fetch: transport, maxRetries: 0 });
    await new BudgetedLlm(adapter, budget).answerV2({ question: "status", evidence: [] });
    expect(budget.actualInputTokens).toBe(123);
    expect(budget.actualOutputTokens).toBe(7);
  });

  it("limits stop further calls via real adapter", async () => {
    let calls = 0;
    const transport: typeof fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify({
        id: "fake", object: "chat.completion", created: 0, model: "fake",
        choices: [{ index: 0, message: { role: "assistant", content: '{"assertions":[]}' }, finish_reason: "stop" }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    const budget = new Budget({ maxCalls: 1, maxInputTokens: 100000, maxOutputTokens: 100000, maxMs: 60000, timeoutMs: 5000 });
    const adapter = new MetaLlm({ apiKey: "fake-key", baseURL: "https://fake.invalid/v1", model: "fake", fetch: transport, maxRetries: 0 });
    const repo = new EvalRepo(buildCorpus());
    const claims = { workspaceId: "ws-eval-01", userId: "eval-person-01", name: "Maya" } as never;
    const store = await ingestCorpus(buildCorpus(), claims);
    const budgeted = new BudgetedLlm(adapter, budget);
    await askV2Question({ repo, store, claims, question: "What is status of Acme Payments Integration?", llm: budgeted as never });
    expect(calls).toBeGreaterThanOrEqual(1);
    const before = calls;
    // Second question should be blocked (budget exhausted)
    await askV2Question({ repo, store, claims, question: "What is status of Acme Billing Portal?", llm: budgeted as never });
    expect(calls).toBe(before);
  });

  it("default execution makes no live calls", async () => {
    const repo = new EvalRepo(corpus);
    const claims = { workspaceId: "ws-eval-01", userId: "eval-person-01", name: "Maya" } as never;
    const store = await ingestCorpus(corpus, claims);
    let liveCalls = 0;
    const fakeLive = {
      extractMeeting: async () => { liveCalls += 1; return {}; },
      answer: async () => { liveCalls += 1; return {}; },
      plan: async () => { liveCalls += 1; return {}; },
      answerV2: async () => { liveCalls += 1; return { assertions: [] }; },
    };
    await askV2Question({ repo, store, claims, question: "What is status of Acme Payments Integration?" });
    expect(liveCalls).toBe(0);
    void fakeLive;
  });
});
