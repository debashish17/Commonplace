/**
 * The LLM seam (ARCHITECTURE.md 12.5). It returns RAW (unvalidated) output; the pipelines
 * validate with Zod, retry once with the validation error, then fall back. P2-D adds
 * `FixtureLlm` and the Meta adapter; this stub keeps the server bootable until then.
 */

export interface MeetingContext {
  zoneId: string;
  accountName?: string;
  projectName?: string;
  /** Phase 6 (P6-B): the booking's agenda, so extraction weighs what the meeting was for. */
  agenda?: string;
}

export interface LlmClient {
  extractMeeting(transcript: string, context: MeetingContext): Promise<unknown>;
  /** `context`: who is asking and what the records are, when the question needs it (my day). */
  answer(question: string, records: unknown[], context?: string): Promise<unknown>;
  /** V2 optional slot: planner (validated with `AskPlan`, retry once). */
  plan?(input: V2PlanInput): Promise<unknown>;
  /** V2 optional slot: grounded answer (validated with `AskV2Response`, retry once). */
  answerV2?(input: V2AnswerInput): Promise<unknown>;
}

/**
 * V2 planner/grounded capabilities (Phase 1, task 1A.2 — optional slots).
 * `plan`/`answerV2` stay optional so existing clients, tests and the
 * demo keep working unchanged; the V2 pipeline validates their raw
 * output with the shared `AskPlan` / `AskV2Response` Zod schemas,
 * retries once, then falls back to abstention. Fixture stubs are
 * deterministic (offline mode), never a live model.
 */
export interface V2PlanInput {
  question: string;
  priorTurns?: string[];
  timezone?: string;
  asOf?: string;
  signal?: AbortSignal;
  maxOutputTokens?: number;
}

export interface V2AnswerInput {
  question: string;
  priorTurns?: string[];
  evidence: unknown[];
  signal?: AbortSignal;
  maxOutputTokens?: number;
}

export interface EmbeddingClient {
  /** `providerKey` identifies the model/dimension bundle; never log the key. */
  embed(texts: string[]): Promise<number[][]>;
  readonly providerKey: string;
}

export interface EmbeddingConfig {
  providerKey: string;
  dimension: number;
  model: string;
}

/** The simplest working implementation: a summary-only extraction and an empty answer. */
export class StubLlm implements LlmClient {
  async extractMeeting(transcript: string): Promise<unknown> {
    return {
      summary: transcript.slice(0, 200),
      decisions: [],
      tasks: [],
      commitments: [],
      milestoneChanges: [],
    };
  }

  async answer(): Promise<unknown> {
    return { answer: "", sourceIds: [] };
  }
}
