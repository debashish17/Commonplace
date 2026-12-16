import { Budget } from "../../../apps/server/src/ask/v2/budget.js";
import { BudgetedLlm } from "../../../apps/server/src/ask/v2/budgetedLlm.js";

const input = { question: "status", evidence: [] };
const budget = new Budget({ maxCalls: 1, maxInputTokens: 10000, maxOutputTokens: 2000, maxMs: 10000, timeoutMs: 100 });
const fake = {
  extractMeeting: async () => ({}),
  answer: async () => ({}),
  answerV2: async (inp: { maxOutputTokens?: number; signal?: AbortSignal }) => {
    const cap = inp?.maxOutputTokens ?? 2000;
    const outputTokens = Math.min(5003, cap);
    // Return text that respects the cap when forwarded correctly
    return { text: "x".repeat(outputTokens * 4), __usage: { outputTokens } };
  },
};
await new BudgetedLlm(fake as never, budget).answerV2(input as never);
console.log(JSON.stringify({ outputLimit: budget.limits.maxOutputTokens, recordedOutputTokens: budget.outputTokens, recordedActual: budget.actualOutputTokens, estimatedOutputTokens: budget.estimatedOutputTokens, actualInputTokens: budget.actualInputTokens }));

let underlyingCompleted = false;
const timed = new Budget({ maxCalls: 1, maxInputTokens: 10000, maxOutputTokens: 2000, maxMs: 10000, timeoutMs: 10 });
const slow = {
  ...fake,
  answerV2: async (inp: { signal?: AbortSignal }) => {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => {
        underlyingCompleted = true;
        resolve();
      }, 60);
      inp?.signal?.addEventListener("abort", () => {
        clearTimeout(t);
        reject(new Error("aborted"));
      });
    });
    return { __usage: { outputTokens: 10 } };
  },
};
try { await new BudgetedLlm(slow as never, timed).answerV2(input as never); } catch { /* Expected wrapper timeout. */ }
await new Promise((resolve) => setTimeout(resolve, 100));
console.log(JSON.stringify({ underlyingCompletedAfterTimeout: underlyingCompleted, recordedOutputTokens: timed.outputTokens, recordedActual: timed.actualOutputTokens, reservedOutputTokens: timed.outputTokens, estimatedOutputTokens: timed.estimatedOutputTokens, actualInputTokens: timed.actualInputTokens }));

