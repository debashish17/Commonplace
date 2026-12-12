import { V2_REQUEST_TIMEOUT_MS } from "@office/shared";

/**
 * Per-request model-stage deadline for Ask V2.
 *
 * One budget (`V2_REQUEST_TIMEOUT_MS`, 30s, unless a caller injects a
 * smaller `requestTimeoutMs` — tests/eval only) covers planning AND the
 * grounded-answer stage together. Previously each stage could burn a
 * full adapter timeout of its own, so a hanging model made a simple
 * structured question wait ~60s (Dec 12 panel journal: four 30s Ember
 * AbortErrors). When the deadline expires the pipeline stops waiting
 * on the model and answers from the deterministic grounded claims.
 */

export interface AskStageDeadline {
  readonly signal: AbortSignal;
  remainingMs(): number;
  dispose(): void;
}

export interface AskDeadline {
  readonly budgetMs: number;
  readonly deadlineAt: number;
  remainingMs(): number;
  /** Begin a model stage bounded by the earlier of the request deadline and `capMs`. Null when expired. */
  beginStage(capMs?: number): AskStageDeadline | null;
}

export function createAskDeadline(requestTimeoutMs?: number, startedAt: number = Date.now()): AskDeadline {
  const budgetMs =
    typeof requestTimeoutMs === "number" && Number.isFinite(requestTimeoutMs) && requestTimeoutMs > 0
      ? Math.floor(requestTimeoutMs)
      : V2_REQUEST_TIMEOUT_MS;
  const deadlineAt = startedAt + budgetMs;
  return {
    budgetMs,
    deadlineAt,
    remainingMs: () => Math.max(0, deadlineAt - Date.now()),
    beginStage(capMs?: number): AskStageDeadline | null {
      const remaining = Math.max(0, deadlineAt - Date.now());
      if (remaining <= 0) return null;
      const stageMs =
        typeof capMs === "number" && Number.isFinite(capMs) && capMs > 0
          ? Math.min(remaining, Math.floor(capMs))
          : remaining;
      if (stageMs <= 0) return null;
      const stageDeadlineAt = Date.now() + stageMs;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), stageMs);
      return {
        signal: controller.signal,
        remainingMs: () => Math.max(0, stageDeadlineAt - Date.now()),
        dispose: () => clearTimeout(timer),
      };
    },
  };
}
