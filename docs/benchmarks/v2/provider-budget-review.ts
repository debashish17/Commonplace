import { MetaLlm } from "../../../apps/server/src/llm/meta.js";
import { Budget } from "../../../apps/server/src/ask/v2/budget.js";
import { BudgetedLlm } from "../../../apps/server/src/ask/v2/budgetedLlm.js";

let requestCap: unknown = null;
let aborted = false;
let completed = false;
const transport: typeof fetch = async (_url, init) => {
  requestCap = JSON.parse(String(init?.body)).max_tokens ?? null;
  let onAbort: (() => void) | null = null;
  const abortPromise = new Promise<never>((_, reject) => {
    onAbort = () => {
      aborted = true;
      reject(new Error("aborted"));
    };
    init?.signal?.addEventListener("abort", onAbort);
  });
  try {
    await Promise.race([
      new Promise((resolve) => setTimeout(resolve, 100)),
      abortPromise,
    ]);
  } catch {
    // Aborted before completion: do not mark completed, propagate abort
    throw new Error("aborted");
  } finally {
    if (onAbort) init?.signal?.removeEventListener("abort", onAbort);
  }
  if (aborted) throw new Error("aborted");
  completed = true;
  return new Response(JSON.stringify({
    id: "fake", object: "chat.completion", created: 0, model: "fake",
    choices: [{ index: 0, message: { role: "assistant", content: '{"assertions":[]}' }, finish_reason: "stop" }],
    usage: { prompt_tokens: 123, completion_tokens: 7, total_tokens: 130 },
  }), { status: 200, headers: { "Content-Type": "application/json" } });
};
const budget = new Budget({ maxCalls: 1, maxInputTokens: 10000, maxOutputTokens: 2000, maxMs: 10000, timeoutMs: 20 });
const adapter = new MetaLlm({ apiKey: "fake-key", baseURL: "https://fake.invalid/v1", model: "fake", fetch: transport, maxRetries: 0 });
try { await new BudgetedLlm(adapter, budget).answerV2({ question: "status", evidence: [] }); } catch { /* Expected timeout. */ }
await new Promise((resolve) => setTimeout(resolve, 200));
console.log(JSON.stringify({ requestCap, providerAborted: aborted, providerCompletedAfterTimeout: completed, actualOutputTokens: budget.actualOutputTokens, actualInputTokens: budget.actualInputTokens, reservedOutputTokens: budget.outputTokens, estimatedOutputTokens: budget.estimatedOutputTokens }));
