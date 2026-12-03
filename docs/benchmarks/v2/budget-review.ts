import { Budget } from "../../../apps/server/src/ask/v2/budget.js";
import { BudgetedLlm } from "../../../apps/server/src/ask/v2/budgetedLlm.js";

const input = { question: "status", evidence: [] };
const budget = new Budget({ maxCalls: 1, maxInputTokens: 10000, maxOutputTokens: 2000, maxMs: 10000, timeoutMs: 100 });
const fake = { extractMeeting: async () => ({}), answer: async () => ({}), answerV2: async () => ({ text: "x".repeat(20000) }) };
await new BudgetedLlm(fake, budget, budget.limits).answerV2(input);
console.log(JSON.stringify({ outputLimit: budget.limits.maxOutputTokens, recordedOutputTokens: budget.outputTokens }));

let underlyingCompleted = false;
const timed = new Budget({ maxCalls: 1, maxInputTokens: 10000, maxOutputTokens: 2000, maxMs: 10000, timeoutMs: 10 });
const slow = { ...fake, answerV2: async () => {
  await new Promise((resolve) => setTimeout(resolve, 60));
  underlyingCompleted = true;
  return {};
} };
try { await new BudgetedLlm(slow, timed, timed.limits).answerV2(input); } catch { /* Expected wrapper timeout. */ }
await new Promise((resolve) => setTimeout(resolve, 100));
console.log(JSON.stringify({ underlyingCompletedAfterTimeout: underlyingCompleted, recordedOutputTokens: timed.outputTokens }));
