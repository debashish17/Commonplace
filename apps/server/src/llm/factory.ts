import type { LlmClient } from "./types.js";
import { FixtureLlm, type AnswerFn } from "./fixture.js";
import {
  MetaLlm,
  transportForModel,
  type MetaReasoningEffort,
  type MetaResponseFormat,
  type MetaTransport,
} from "./meta.js";

export interface CreateLlmOptions {
  /** Set (from `LLM_API_KEY`) selects the Meta adapter; unset selects `FixtureLlm`. */
  apiKey?: string;
  baseURL?: string;
  model?: string;
  responseFormat?: MetaResponseFormat;
  reasoningEffort?: MetaReasoningEffort;
  fetch?: typeof fetch;
  /**
   * Wire transport. Unset derives from the model: Ember models use Responses,
   * existing Spark configs keep Chat Completions (ARCHITECTURE.md 12.5).
   */
  transport?: MetaTransport;
  timeoutMs?: number;
  maxOutputTokens?: number;
  temperature?: number;
  topP?: number;
  maxRetries?: number;
  /**
   * Builds raw answers for `FixtureLlm`. P3-B passes P2-E's `fixtureAnswer` here;
   * until then the fixture abstains.
   */
  answer?: AnswerFn;
  onDebug?: (message: string) => void;
}

/**
 * Builds the server's LLM client: the Meta adapter when a key is configured, otherwise
 * the deterministic fixture. P3-B calls this from `deps.ts`; `/health` already reports
 * which one is running (`llm: <provider>` vs `llm: fixture`).
 */
export function createLlm(options: CreateLlmOptions = {}): LlmClient {
  if (!options.apiKey) {
    return new FixtureLlm(options.answer);
  }
  const model = options.model ?? "muse-spark-1.3";
  return new MetaLlm({
    baseURL: options.baseURL ?? "https://api.meta.ai/v1",
    model,
    apiKey: options.apiKey,
    responseFormat: options.responseFormat,
    reasoningEffort: options.reasoningEffort,
    fetch: options.fetch,
    transport: options.transport ?? transportForModel(model),
    timeoutMs: options.timeoutMs,
    maxOutputTokens: options.maxOutputTokens,
    temperature: options.temperature,
    topP: options.topP,
    maxRetries: options.maxRetries,
    onDebug: options.onDebug,
  });
}
