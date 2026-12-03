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

  constructor(public limits: BudgetLimits) {}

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

  recordCall(inputTokens: number, outputTokens: number, retries: number, failed: boolean): void {
    this.calls += 1 + retries;
    this.inputTokens += inputTokens;
    this.outputTokens += outputTokens;
    this.retries += retries;
    if (failed) this.failures += 1;
  }
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
