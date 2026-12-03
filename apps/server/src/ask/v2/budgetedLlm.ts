import type { LlmClient } from "../../llm/types.js";
import { Budget, estimateTokens } from "./budget.js";

/**
 * Wraps an LlmClient to enforce budget limits and timeouts at the
 * provider boundary. Reserves budget before dispatch, forwards
 * AbortSignal and output-token caps, and records provider-reported
 * usage (or conservative estimates for failures/timeouts).
 */
export class BudgetedLlm implements LlmClient {
  constructor(
    private inner: LlmClient,
    private budget: Budget,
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
    const maxOutput = Math.min(2000, this.budget.remainingOutputTokens());
    if (maxOutput <= 0 || !this.budget.reserve(inputTokens, maxOutput)) {
      throw new Error("budget exhausted: plan call blocked");
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.budget.limits.timeoutMs);
    let outputTokens = maxOutput; // conservative reserve
    let actualOutput: number | undefined;
    let failed = false;
    try {
      const withSignal = { ...input, signal: controller.signal, maxOutputTokens: maxOutput };
      const result = await Promise.race([
        this.inner.plan(withSignal as never),
        new Promise<never>((_, reject) => {
          controller.signal.addEventListener("abort", () => reject(new Error("timeout")));
        }),
      ]);
      // Try to get provider-reported usage if available (fake provider may include __usage)
      const maybeUsage = (result as { __usage?: { outputTokens?: number } })?.__usage;
      if (maybeUsage?.outputTokens !== undefined) {
        actualOutput = maybeUsage.outputTokens;
        outputTokens = maybeUsage.outputTokens;
      } else {
        outputTokens = estimateTokens(JSON.stringify(result));
        actualOutput = undefined;
      }
      return result;
    } catch (e) {
      failed = true;
      // Keep reserved output as consumed (conservative)
      actualOutput = undefined;
      throw e;
    } finally {
      clearTimeout(timeout);
      // Adjust from reserved maxOutput to actual (or keep reserved if failed/unknown)
      if (!failed && actualOutput !== undefined) {
        this.budget.adjustAfterCall(maxOutput, actualOutput, false);
      } else if (failed) {
        // Keep reserved (already counted), mark failure
        this.budget.failures += 1;
      }
      // For success with estimated output, adjust
      if (!failed && actualOutput === undefined) {
        // outputTokens is estimated, adjust from reserved
        this.budget.outputTokens -= maxOutput - outputTokens;
        this.budget.estimatedOutputTokens -= maxOutput - outputTokens;
        this.budget.actualOutputTokens += outputTokens;
      }
    }
  }

  async answerV2(input: Parameters<NonNullable<LlmClient["answerV2"]>>[0]): Promise<unknown> {
    if (!this.inner.answerV2) throw new Error("answerV2 not supported");
    const inputTokens = estimateTokens(JSON.stringify(input));
    const maxOutput = Math.min(2000, this.budget.remainingOutputTokens());
    if (maxOutput <= 0 || !this.budget.reserve(inputTokens, maxOutput)) {
      throw new Error("budget exhausted: answerV2 call blocked");
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.budget.limits.timeoutMs);
    let outputTokens = maxOutput;
    let actualOutput: number | undefined;
    let failed = false;
    try {
      const withSignal = { ...input, signal: controller.signal, maxOutputTokens: maxOutput };
      const result = await Promise.race([
        this.inner.answerV2(withSignal as never),
        new Promise<never>((_, reject) => {
          controller.signal.addEventListener("abort", () => reject(new Error("timeout")));
        }),
      ]);
      const maybeUsage = (result as { __usage?: { outputTokens?: number } })?.__usage;
      if (maybeUsage?.outputTokens !== undefined) {
        actualOutput = maybeUsage.outputTokens;
        outputTokens = maybeUsage.outputTokens;
      } else {
        outputTokens = estimateTokens(JSON.stringify(result));
        actualOutput = undefined;
      }
      return result;
    } catch (e) {
      failed = true;
      throw e;
    } finally {
      clearTimeout(timeout);
      if (!failed && actualOutput !== undefined) {
        this.budget.adjustAfterCall(maxOutput, actualOutput, false);
      } else if (failed) {
        this.budget.failures += 1;
      }
      if (!failed && actualOutput === undefined) {
        this.budget.outputTokens -= maxOutput - outputTokens;
        this.budget.estimatedOutputTokens -= maxOutput - outputTokens;
        this.budget.actualOutputTokens += outputTokens;
      }
    }
  }
}
