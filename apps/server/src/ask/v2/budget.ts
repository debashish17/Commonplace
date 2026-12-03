/**
 * Budget enforcement for live runs (Phase 2 evaluation).
 * Tracks provider calls, input/output tokens, retries, failures and
 * elapsed time. All limits are explicit and must be supplied when
 * --live is used. No monetary cost limit is claimed.
 */
export interface BudgetLimits {
  maxCalls: number;
  maxInputTokens: number;
  maxOutputTokens: number;
  maxMs: number;
  timeoutMs: number;
}

export class Budget {
  calls = 0;
  inputTokens = 0;
  outputTokens = 0;
  retries = 0;
  failures = 0;
  start = Date.now();
  /** Estimated vs actual output tokens (provider-reported when available). */
  estimatedOutputTokens = 0;
  actualOutputTokens = 0;

  constructor(public limits: BudgetLimits) {
    for (const [k, v] of Object.entries(limits)) {
      if (!Number.isFinite(v) || !Number.isInteger(v) || v <= 0) {
        throw new Error(`Budget limit ${k} must be a positive finite integer, got ${v}`);
      }
    }
  }

  resetTimer(): void {
    this.start = Date.now();
  }

  elapsedMs(): number {
    return Date.now() - this.start;
  }

  elapsedMs(): number {
    return Date.now() - this.start;
  }

  remainingCalls(): number {
    return this.limits.maxCalls - this.calls;
  }

  remainingInputTokens(): number {
    return this.limits.maxInputTokens - this.inputTokens;
  }

  remainingOutputTokens(): number {
    return this.limits.maxOutputTokens - this.outputTokens;
  }

  remainingMs(): number {
    return this.limits.maxMs - this.elapsedMs();
  }

  canCall(inputTokens: number, maxOutputTokens: number): boolean {
    if (this.calls >= this.limits.maxCalls) return false;
    if (this.inputTokens + inputTokens > this.limits.maxInputTokens) return false;
    if (this.outputTokens + maxOutputTokens > this.limits.maxOutputTokens) return false;
    if (this.elapsedMs() >= this.limits.maxMs) return false;
    if (this.remainingMs() < this.limits.timeoutMs) return false;
    return true;
  }

  reserve(inputTokens: number, maxOutputTokens: number): boolean {
    if (!this.canCall(inputTokens, maxOutputTokens)) return false;
    this.calls += 1;
    this.inputTokens += inputTokens;
    this.outputTokens += maxOutputTokens;
    this.estimatedOutputTokens += maxOutputTokens;
    return true;
  }

  recordCall(inputTokens: number, outputTokens: number, retries: number, failed: boolean, actualOutputTokens?: number): void {
    // recordCall is now deprecated for pre-reserved path; kept for compatibility
    this.calls += 1 + retries;
    this.inputTokens += inputTokens;
    this.outputTokens += outputTokens;
    this.retries += retries;
    if (failed) this.failures += 1;
    if (actualOutputTokens !== undefined) this.actualOutputTokens += actualOutputTokens;
  }

  /** Adjust reservation after actual usage is known (provider-reported). */
  adjustAfterCall(reservedMaxOutput: number, actualOutput: number, failed: boolean): void {
    // If actual is known, replace estimated with actual; if failed/unknown, keep reserved (conservative)
    if (!failed && actualOutput >= 0) {
      this.outputTokens -= reservedMaxOutput - actualOutput;
      this.actualOutputTokens += actualOutput;
      this.estimatedOutputTokens -= reservedMaxOutput - actualOutput;
    }
    if (failed) {
      this.failures += 1;
      // Keep reserved output as consumed (conservative), do not free
    }
  }
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
