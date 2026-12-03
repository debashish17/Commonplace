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
    const inputTokens = estimateTokens(JSON.stringify(input) + JSON.stringify({ system: "plan", schema: "AskPlan" }));
    const maxOutput = Math.min(2000, this.budget.remainingOutputTokens());
    if (maxOutput <= 0 || !this.budget.reserve(inputTokens, maxOutput)) {
      throw new Error("budget exhausted: plan call blocked");
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.budget.limits.timeoutMs);
    let actualOutput: number | undefined;
    let failed = false;
    let result: unknown;
    try {
      const withSignal = { ...input, signal: controller.signal, maxOutputTokens: maxOutput };
      result = await this.inner.plan(withSignal as never);
      // Check for provider-reported usage via lastUsage (MetaLlm) or __usage (fake)
      const maybeUsage = (result as { __usage?: { outputTokens?: number } })?.__usage;
      const metaUsage = (this.inner as unknown as { lastUsage?: { outputTokens: number } }).lastUsage;
      if (maybeUsage?.outputTokens !== undefined) {
        actualOutput = maybeUsage.outputTokens;
      } else if (metaUsage?.outputTokens !== undefined) {
        actualOutput = metaUsage.outputTokens;
      } else {
        actualOutput = estimateTokens(JSON.stringify(result));
      }
    } catch (e) {
      failed = true;
      throw e;
    } finally {
      clearTimeout(timeout);
      if (!failed && actualOutput !== undefined) {
        this.budget.adjustAfterCall(maxOutput, actualOutput, false);
      } else if (failed) {
        // Conservative: keep reserved output as consumed, record actual as reserved
        this.budget.actualOutputTokens += maxOutput;
        this.budget.failures += 1;
      } else {
        this.budget.actualOutputTokens += actualOutput ?? 0;
      }
    }
    return result;
  }

  async answerV2(input: Parameters<NonNullable<LlmClient["answerV2"]>>[0]): Promise<unknown> {
    if (!this.inner.answerV2) throw new Error("answerV2 not supported");
    const inputTokens = estimateTokens(JSON.stringify(input) + JSON.stringify({ system: "assertions", schema: "V2Assertions" }));
    const maxOutput = Math.min(2000, this.budget.remainingOutputTokens());
    if (maxOutput <= 0 || !this.budget.reserve(inputTokens, maxOutput)) {
      throw new Error("budget exhausted: answerV2 call blocked");
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.budget.limits.timeoutMs);
    let actualOutput: number | undefined;
    let failed = false;
    let result: unknown;
    try {
      const withSignal = { ...input, signal: controller.signal, maxOutputTokens: maxOutput };
      result = await this.inner.answerV2(withSignal as never);
      const maybeUsage = (result as { __usage?: { outputTokens?: number } })?.__usage;
      const metaUsage = (this.inner as unknown as { lastUsage?: { outputTokens: number } }).lastUsage;
      if (maybeUsage?.outputTokens !== undefined) {
        actualOutput = maybeUsage.outputTokens;
      } else if (metaUsage?.outputTokens !== undefined) {
        actualOutput = metaUsage.outputTokens;
      } else {
        actualOutput = estimateTokens(JSON.stringify(result));
      }
    } catch (e) {
      failed = true;
      throw e;
    } finally {
      clearTimeout(timeout);
      if (!failed && actualOutput !== undefined) {
        this.budget.adjustAfterCall(maxOutput, actualOutput, false);
      } else if (failed) {
        this.budget.actualOutputTokens += maxOutput;
        this.budget.failures += 1;
      } else {
        this.budget.actualOutputTokens += actualOutput ?? 0;
      }
    }
    return result;
  }
}
