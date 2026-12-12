import { describe, expect, it } from "vitest";
import { WORKSPACE_ID, type AuthClaims } from "@office/shared";
import { InMemoryRepo } from "../../db/repo.js";
import { createInMemoryMemoryStore } from "../../memory/store.js";
import { askV2Question } from "./pipeline.js";
import { resetContexts } from "./context.js";

/**
 * Ask latency follow-up (Dec 12 panel journal: four Ember 30s timeouts
 * made simple structured questions wait ~a minute — one full timeout for
 * planning, another for the answer stage). The whole request must stay
 * inside the existing V2 request deadline (30s by default) across BOTH
 * model stages, fall back to the grounded deterministic claims when a
 * stage hangs, and make no model calls at all for an unambiguous
 * structured follow-up already resolved from stored context.
 * Offline only: hanging stubs, injected small deadlines, no provider.
 */

const CLAIMS: AuthClaims = { userId: "maya", name: "Maya", workspaceId: WORKSPACE_ID };
const STATUS_Q = "What is the status of the Acme Payments Integration project?";
const VALID_PLAN = {
  intents: ["project_status"],
  operations: ["structured_current"],
  entities: [],
  limit: 10,
};

function hangUntilAbort(counters: { calls: number; aborted: boolean }) {
  return (input?: { signal?: AbortSignal }) =>
    new Promise<never>((_resolve, reject) => {
      counters.calls += 1;
      const signal = input?.signal;
      if (!signal) return; // never settles: race must abandon it anyway
      if (signal.aborted) {
        counters.aborted = true;
        reject(new Error("AbortError"));
        return;
      }
      signal.addEventListener(
        "abort",
        () => {
          counters.aborted = true;
          reject(new Error("AbortError"));
        },
        { once: true },
      );
    });
}

describe("askV2 request deadline across planning and answer", () => {
  it("falls back to grounded claims when planning hangs, without a redundant answer call", async () => {
    resetContexts();
    const repo = new InMemoryRepo();
    const planCounters = { calls: 0, aborted: false };
    let answerCalls = 0;
    const llm = {
      extractMeeting: async () => ({}),
      answer: async () => ({}),
      plan: hangUntilAbort(planCounters),
      answerV2: async () => {
        answerCalls += 1;
        return { assertions: [] };
      },
    };
    const started = Date.now();
    const result = await askV2Question({
      repo,
      store: createInMemoryMemoryStore(),
      claims: CLAIMS,
      question: STATUS_Q,
      llm: llm as never,
      requestTimeoutMs: 300,
    });
    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThan(1_500);
    expect(planCounters.calls).toBe(1);
    expect(planCounters.aborted).toBe(true);
    // A timed-out plan must not burn a second full timeout on answerV2.
    expect(answerCalls).toBe(0);
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") return;
    expect(result.answer).toContain("Go-live");
    expect(result.claims.every((c) => c.evidence.length > 0)).toBe(true);
  });

  it("bounds a hanging answer stage by the same deadline and keeps deterministic claims", async () => {
    resetContexts();
    const repo = new InMemoryRepo();
    const baseline = await askV2Question({
      repo,
      store: createInMemoryMemoryStore(),
      claims: CLAIMS,
      question: STATUS_Q,
    });
    expect(baseline.kind).toBe("answer");
    let planCalls = 0;
    let answerCalls = 0;
    const llm = {
      extractMeeting: async () => ({}),
      answer: async () => ({}),
      plan: async () => {
        planCalls += 1;
        return structuredClone(VALID_PLAN);
      },
      // Ignores the abort signal entirely: the pipeline race must still bound the wait.
      answerV2: () => {
        answerCalls += 1;
        return new Promise<never>(() => {});
      },
    };
    const started = Date.now();
    const result = await askV2Question({
      repo,
      store: createInMemoryMemoryStore(),
      claims: CLAIMS,
      question: STATUS_Q,
      llm: llm as never,
      requestTimeoutMs: 600,
    });
    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThan(2_500);
    expect(planCalls).toBe(1);
    expect(answerCalls).toBe(1);
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer" || baseline.kind !== "answer") return;
    expect(result.answer).toBe(baseline.answer);
    expect(result.claims).toEqual(baseline.claims);
  });

  it("makes no model calls for an unambiguous structured follow-up resolved from context", async () => {
    resetContexts();
    const repo = new InMemoryRepo();
    const store = createInMemoryMemoryStore();
    const first = await askV2Question({ repo, store, claims: CLAIMS, question: STATUS_Q });
    expect(first.kind).toBe("answer");

    let planCalls = 0;
    let answerCalls = 0;
    const counting = {
      extractMeeting: async () => ({}),
      answer: async () => ({}),
      plan: async () => {
        planCalls += 1;
        throw new Error("plan must not be called for a structured follow-up");
      },
      answerV2: async () => {
        answerCalls += 1;
        throw new Error("answerV2 must not be called for a structured follow-up");
      },
    };
    const followUp = await askV2Question({
      repo,
      store,
      claims: CLAIMS,
      question: "Who owns that blocked task?",
      priorTurns: [STATUS_Q],
      llm: counting as never,
    });
    const baseline = await askV2Question({
      repo,
      store,
      claims: CLAIMS,
      question: "Who owns that blocked task?",
      priorTurns: [STATUS_Q],
    });
    expect(planCalls).toBe(0);
    expect(answerCalls).toBe(0);
    expect(followUp.kind).toBe("answer");
    if (followUp.kind !== "answer" || baseline.kind !== "answer") return;
    expect(followUp.answer).toBe(baseline.answer);
    expect(followUp.claims).toEqual(baseline.claims);
    // 555c009 scope: only the blocked task's owner, not every open task.
    expect(followUp.answer).toContain("Fix webhook signature validation");
    expect(followUp.answer).toContain("Maya");
    expect(followUp.answer).not.toContain("Arjun");
  });

  it("still calls the planner when a follow-up carries no unambiguous structured intent", async () => {
    resetContexts();
    const repo = new InMemoryRepo();
    const store = createInMemoryMemoryStore();
    const first = await askV2Question({ repo, store, claims: CLAIMS, question: STATUS_Q });
    expect(first.kind).toBe("answer");

    let planCalls = 0;
    const llm = {
      extractMeeting: async () => ({}),
      answer: async () => ({}),
      plan: async () => {
        planCalls += 1;
        return structuredClone(VALID_PLAN);
      },
      answerV2: async () => ({ assertions: [] }),
    };
    const result = await askV2Question({
      repo,
      store,
      claims: CLAIMS,
      question: "Tell me more about it",
      priorTurns: [STATUS_Q],
      llm: llm as never,
    });
    expect(planCalls).toBeGreaterThanOrEqual(1);
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") return;
    expect(result.answer).toContain("Go-live");
  });
});
