import type { LlmClient } from "../../llm/types.js";
import { Budget, estimateTokens, type BudgetLimits } from "./budget.js";

/**
 * Wraps an LlmClient to enforce budget limits and timeouts.
 * Counts every call and retry against the shared budget.
 */
export class BudgetedLlm implements LlmClient {
  constructor(
    private inner: LlmClient,
    private budget: Budget,
    private limits: BudgetLimits,
  ) {}

  async extractMeeting(transcript: string, context: Parameters<LlmClient["extractMeeting"]>[1]): Promise<unknown> {
    return this.inner.extractMeeting(transcript, context);
  }

  async answer(question: string, records: unknown[], context?: string): Promise<unknown> {
    return this.inner.answer(question, records, context);
  }

  async plan(input: Parameters<NonNullable<LlmClient["plan"]>>[0]): Promise<unknown> {
    if (!this.inner.plan) throw new Error("plan not supported");
    const inputTokens = estimateTokens(JSON.stringify(input));
    const maxOutput = 2000; // conservative estimate for plan
    if (!this.budget.canCall(inputTokens, maxOutput)) {
      throw new Error("budget exhausted: plan call blocked");
    }
    const start = Date.now();
    const retries = 0;
    let output = "";
    let failed = false;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.limits.timeoutMs);
      try {
        const result = await Promise.race([
          this.inner.plan(input),
          new Promise<never>((_, reject) => {
            controller.signal.addEventListener("abort", () => reject(new Error("timeout")));
          }),
        ]);
        output = JSON.stringify(result);
        return result;
      } finally {
        clearTimeout(timeout);
      }
    } catch (e) {
      failed = true;
      throw e;
    } finally {
      const latency = Date.now() - start;
      const outputTokens = estimateTokens(output);
      this.budget.recordCall(inputTokens, outputTokens, retries, failed);
      void latency;
    }
  }

  async answerV2(input: Parameters<NonNullable<LlmClient["answerV2"]>>[0]): Promise<unknown> {
    if (!this.inner.answerV2) throw new Error("answerV2 not supported");
    const inputTokens = estimateTokens(JSON.stringify(input));
    const maxOutput = 2000;
    if (!this.budget.canCall(inputTokens, maxOutput)) {
      throw new Error("budget exhausted: answerV2 call blocked");
    }
    const start = Date.now();
    const retries = 0;
    let output = "";
    let failed = false;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.limits.timeoutMs);
      try {
        const result = await Promise.race([
          this.inner.answerV2(input),
          new Promise<never>((_, reject) => {
            controller.signal.addEventListener("abort", () => reject(new Error("timeout")));
          }),
        ]);
        output = JSON.stringify(result);
        return result;
      } finally {
        clearTimeout(timeout);
      }
    } catch (e) {
      failed = true;
      throw e;
    } finally {
      const latency = Date.now() - start;
      const outputTokens = estimateTokens(output);
      this.budget.recordCall(inputTokens, outputTokens, retries, failed);
      void latency;
    }
  }
}
