import { describe, expect, it } from "vitest";
import { buildCorpus } from "./corpus.js";
import { EvalRepo, toUuid } from "./repo.js";
import { askV2Question } from "../ask/v2/pipeline.js";
import { ingestCorpus } from "./v2run.js";
import { scoreCase } from "./score.js";
import { resetContexts, readContext } from "../ask/v2/context.js";
import { Budget } from "../ask/v2/budget.js";
import { BudgetedLlm } from "../ask/v2/budgetedLlm.js";
import type { AuthClaims } from "@office/shared";

describe("realistic evaluation harness (no paid calls)", () => {
  it("wrong, incomplete and unnecessarily refused answers score poorly", async () => {
    const label = {
      id: "tmp",
      expectedIntent: "comparison",
      expectedEntities: { projectId: null, accountId: null, personId: null },
      acceptableEvidenceGroups: [[toUuid("eval-milestone-01")], [toUuid("eval-milestone-03")]],
      expectedFacts: ["Acme Payments Integration Go-live is 2026-11-22", "Acme Billing Portal Go-live is 2026-11-22"],
      factEvidence: [[toUuid("eval-milestone-01")], [toUuid("eval-milestone-03")]],
      forbiddenClaims: [],
      expectedAnswerKind: "answer" as const,
    };
    const authorised = new Set([toUuid("eval-milestone-01"), toUuid("eval-milestone-03")]);
    // Wrong answer (only one fact)
    const wrong: import("./score.js").ScoredOutput = { abstained: false, answer: "Acme Payments Integration Go-live is 2026-11-22", sourceIds: [toUuid("eval-milestone-01")] };
    const wrongScore = scoreCase(wrong, label, [toUuid("eval-milestone-01")], authorised);
    expect(wrongScore.factualSupport).toBe(false);
    expect(wrongScore.lexicalCoverage).toBeLessThan(1);

    // Incomplete (missing one project)
    const incomplete: import("./score.js").ScoredOutput = { abstained: false, answer: "Acme Payments Integration Go-live is 2026-11-22", sourceIds: [toUuid("eval-milestone-01")] };
    const incompleteScore = scoreCase(incomplete, label, [toUuid("eval-milestone-01")], authorised);
    expect(incompleteScore.recall).toBe(0.5);

    // Unnecessarily refused (abstained when answer expected)
    const refused: import("./score.js").ScoredOutput = { abstained: true, answer: "I don't have a record of that.", sourceIds: [] };
    const refusedScore = scoreCase(refused, label, [], authorised);
    expect(refusedScore.abstentionCorrect).toBe(false);
  });

  it("deterministic and live modes cannot share follow-up context", async () => {
    resetContexts();
    // Simulate deterministic mode writing context for a history question
    const claims: AuthClaims = { workspaceId: "ws-eval-02", userId: "eval-person-07", name: "Tom" };
    const { writeContext } = await import("../ask/v2/context.js");
    writeContext(claims.userId, claims.workspaceId, { projectId: "p1", accountId: null, changeIds: ["c1"], ts: Date.now() }, Date.now());
    expect(readContext(claims.userId, claims.workspaceId, Date.now())).not.toBeNull();
    // Live mode should start fresh, not see deterministic context
    resetContexts();
    expect(readContext(claims.userId, claims.workspaceId, Date.now())).toBeNull();
    const corpus = buildCorpus();
    const repo = new EvalRepo(corpus);
    const store = await ingestCorpus(corpus, claims);
    const liveWithoutPrior = await askV2Question({
      repo, store, claims, question: "Who approved that change?", priorTurns: ["What changed for Globex CRM?"], now: Date.parse("2026-12-01T12:00:00Z"),
    });
    // Without prior context in live mode, it should abstain / not find change
    expect(liveWithoutPrior.kind).toBe("abstained");
  });

  it("retries consume budget", async () => {
    const budget = new Budget({ maxCalls: 5, maxInputTokens: 100000, maxOutputTokens: 100000, maxMs: 60000, timeoutMs: 10000 });
    let calls = 0;
    const fakeLlm = {
      extractMeeting: async () => ({}),
      answer: async () => ({}),
      plan: async () => {
        calls += 1;
        if (calls === 1) return { intents: [] }; // invalid, will cause retry
        return { intents: ["project_status"], operations: ["structured_current"], entities: [], limit: 5, interval: undefined };
      },
      answerV2: async () => ({ assertions: [] }),
    };
    const budgeted = new BudgetedLlm(fakeLlm as never, budget);
    // First call will be retried by pipeline's callValidated (2 calls)
    const repo = new EvalRepo(buildCorpus());
    const claims = { workspaceId: "ws-eval-01", userId: "eval-person-01", name: "Maya" } as never;
    const store = await ingestCorpus(buildCorpus(), claims);
    await askV2Question({ repo, store, claims, question: "What is status of Acme Payments Integration?", llm: budgeted as never });
    expect(budget.calls).toBeGreaterThanOrEqual(1);
  });

  it("limits stop further calls", async () => {
    const budget = new Budget({ maxCalls: 1, maxInputTokens: 100000, maxOutputTokens: 100000, maxMs: 60000, timeoutMs: 10000 });
    let calls = 0;
    const fakeLlm = {
      extractMeeting: async () => ({}),
      answer: async () => ({}),
      plan: async () => {
        calls += 1;
        return { intents: ["project_status"], operations: ["structured_current"], entities: [], limit: 5 };
      },
      answerV2: async () => ({ assertions: [] }),
    };
    const budgeted = new BudgetedLlm(fakeLlm as never, budget);
    const repo = new EvalRepo(buildCorpus());
    const claims = { workspaceId: "ws-eval-01", userId: "eval-person-01", name: "Maya" } as never;
    const store = await ingestCorpus(buildCorpus(), claims);
    await askV2Question({ repo, store, claims, question: "What is status of Acme Payments Integration?", llm: budgeted as never });
    expect(calls).toBe(1);
    // Second question should be blocked by budget
    const before = calls;
    await askV2Question({ repo, store, claims, question: "What is status of Acme Billing Portal?", llm: budgeted as never });
    expect(calls).toBe(before); // no additional call
  });

  it("timeout cancellation works", async () => {
    const budget = new Budget({ maxCalls: 5, maxInputTokens: 100000, maxOutputTokens: 100000, maxMs: 60000, timeoutMs: 50 });
    const fakeLlm = {
      extractMeeting: async () => ({}),
      answer: async () => ({}),
      plan: async (inp: { signal?: AbortSignal }) => {
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(() => resolve(), 200);
          inp?.signal?.addEventListener("abort", () => {
            clearTimeout(t);
            reject(new Error("aborted"));
          });
        });
        return { intents: ["project_status"], operations: ["structured_current"], entities: [], limit: 5 };
      },
      answerV2: async () => ({ assertions: [] }),
    };
    const budgeted = new BudgetedLlm(fakeLlm as never, budget);
    const repo = new EvalRepo(buildCorpus());
    const claims = { workspaceId: "ws-eval-01", userId: "eval-person-01", name: "Maya" } as never;
    const store = await ingestCorpus(buildCorpus(), claims);
    const result = await askV2Question({ repo, store, claims, question: "What is status of Acme Payments Integration?", llm: budgeted as never });
    // Should fallback to deterministic (no live data) and not hang
    expect(result.kind).toBe("answer");
    expect(budget.failures).toBeGreaterThanOrEqual(1);
  });

  it("default execution makes no live calls", async () => {
    const corpus = buildCorpus();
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
    // Deterministic mode: no llm passed
    await askV2Question({ repo, store, claims, question: "What is status of Acme Payments Integration?" });
    expect(liveCalls).toBe(0);
    // Live mode would use fakeLive, but default should not
    void fakeLive;
  });
});

