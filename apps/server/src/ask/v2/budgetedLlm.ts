import type { LlmClient } from "../../llm/types.js";
import { Budget, estimateTokens } from "./budget.js";
import { AskPlan, ASSERTIONS_JSON_SCHEMA } from "@office/shared";

/**
 * Wraps an LlmClient to enforce budget limits and timeouts at the
 * provider boundary. Reserves budget before dispatch, forwards
 * AbortSignal and output-token caps, and records provider-reported
 * usage separately from estimates. Timeouts or missing usage retain
 * reservations but do not increase actual usage.
 *
 * Input-token caps are best-effort estimates (length/4) over the final
 * system prompt, user prompt and schema; provider-reported prompt_tokens
 * are preferred when available. See Budget for separation.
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
    // Final request accounting: system prompt + user prompt + schema (not placeholder names)
    const system =
      "You plan a read-only question about office records. Reply with JSON only matching the schema. Operations may only be read-only retrievals; you never supply SQL, a workspace, or writes. Resolve entity NAMES only from the question itself; the server resolves IDs deterministically.";
    const user =
      `Question: ${input.question}` +
      (input.priorTurns?.length ? `\nPrior questions: ${input.priorTurns.join(" | ")}` : "") +
      (input.timezone ? `\nTimezone: ${input.timezone}` : "") +
      (input.asOf ? `\nAs of: ${input.asOf}` : "");
    const schemaStr = JSON.stringify((AskPlan as unknown as { toJSONSchema: () => unknown }).toJSONSchema());
    const inputTokens = estimateTokens(system + user + schemaStr);
    const maxOutput = Math.min(2000, this.budget.remainingOutputTokens());
    if (maxOutput <= 0 || !this.budget.reserve(inputTokens, maxOutput)) {
      throw new Error("budget exhausted: plan call blocked");
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.budget.limits.timeoutMs);
    // Compose the caller's request-deadline signal with the budget
    // timeout so a pipeline deadline aborts the provider call instead
    // of merely abandoning it at this wrapper.
    const signal = input.signal ? AbortSignal.any([input.signal, controller.signal]) : controller.signal;
    let actualInput: number | undefined;
    let actualOutput: number | undefined;
    let failed = false;
    let result: unknown;
    try {
      const withSignal = { ...input, signal, maxOutputTokens: maxOutput };
      result = await this.inner.plan(withSignal as never);
      const maybeUsage = (result as { __usage?: { inputTokens?: number; outputTokens?: number } })?.__usage;
      const metaUsage = (this.inner as unknown as { lastUsage?: { inputTokens: number; outputTokens: number } }).lastUsage;
      if (maybeUsage?.outputTokens !== undefined) actualOutput = maybeUsage.outputTokens;
      else if (metaUsage?.outputTokens !== undefined) actualOutput = metaUsage.outputTokens;
      if (maybeUsage?.inputTokens !== undefined) actualInput = maybeUsage.inputTokens;
      else if (metaUsage?.inputTokens !== undefined) actualInput = metaUsage.inputTokens;
    } catch (e) {
      failed = true;
      throw e;
    } finally {
      clearTimeout(timeout);
      if (!failed) {
        if (actualInput !== undefined) this.budget.adjustInputAfterCall(inputTokens, actualInput);
        if (actualOutput !== undefined) this.budget.adjustAfterCall(maxOutput, actualOutput, false);
      } else {
        // Keep reserved allowance, do not increase actual usage
        this.budget.adjustAfterCall(maxOutput, 0, true);
      }
    }
    return result;
  }

  async answerV2(input: Parameters<NonNullable<LlmClient["answerV2"]>>[0]): Promise<unknown> {
    if (!this.inner.answerV2) throw new Error("answerV2 not supported");
    const system =
      "You select TYPED FACTUAL ASSERTIONS about office records from the evidence only. Reply with JSON only matching the schema: { assertions: [...] }. Each assertion has a kind (date/count/owner/approvedChange/statement), subject id, value(s), optional negated flag, and at least one evidence item citing records from the evidence. Never invent values: dates, counts, owners and change dates must equal the evidence exactly. If nothing is supported, return an empty assertions array. NEVER produce prose.";
    const user =
      `Question: ${input.question}` +
      (input.priorTurns?.length ? `\nPrior questions: ${input.priorTurns.join(" | ")}` : "") +
      `\nEvidence (refs and values):\n${JSON.stringify(input.evidence)}`;
    const schemaStr = JSON.stringify(ASSERTIONS_JSON_SCHEMA as unknown as Record<string, unknown>);
    const inputTokens = estimateTokens(system + user + schemaStr);
    const maxOutput = Math.min(2000, this.budget.remainingOutputTokens());
    if (maxOutput <= 0 || !this.budget.reserve(inputTokens, maxOutput)) {
      throw new Error("budget exhausted: answerV2 call blocked");
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.budget.limits.timeoutMs);
    const signal = input.signal ? AbortSignal.any([input.signal, controller.signal]) : controller.signal;
    let actualInput: number | undefined;
    let actualOutput: number | undefined;
    let failed = false;
    let result: unknown;
    try {
      const withSignal = { ...input, signal, maxOutputTokens: maxOutput };
      result = await this.inner.answerV2(withSignal as never);
      const maybeUsage = (result as { __usage?: { inputTokens?: number; outputTokens?: number } })?.__usage;
      const metaUsage = (this.inner as unknown as { lastUsage?: { inputTokens: number; outputTokens: number } }).lastUsage;
      if (maybeUsage?.outputTokens !== undefined) actualOutput = maybeUsage.outputTokens;
      else if (metaUsage?.outputTokens !== undefined) actualOutput = metaUsage.outputTokens;
      if (maybeUsage?.inputTokens !== undefined) actualInput = maybeUsage.inputTokens;
      else if (metaUsage?.inputTokens !== undefined) actualInput = metaUsage.inputTokens;
    } catch (e) {
      failed = true;
      throw e;
    } finally {
      clearTimeout(timeout);
      if (!failed) {
        if (actualInput !== undefined) this.budget.adjustInputAfterCall(inputTokens, actualInput);
        if (actualOutput !== undefined) this.budget.adjustAfterCall(maxOutput, actualOutput, false);
      } else {
        this.budget.adjustAfterCall(maxOutput, 0, true);
      }
    }
    return result;
  }
}
