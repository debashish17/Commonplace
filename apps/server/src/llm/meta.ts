import OpenAI from "openai";
import { ASSERTIONS_JSON_SCHEMA, AskPlan, ExtractionResult } from "@office/shared";
import type { LlmClient, MeetingContext } from "./types.js";

/**
 * An `LlmClient` that accepts the pipeline's validation error on retry, so the second
 * attempt can correct its JSON instead of guessing again. The pipeline probes for this
 * with `supportsFeedback` and otherwise re-calls `extractMeeting`.
 */
export interface FeedbackLlm extends LlmClient {
  extractMeetingWithFeedback(
    transcript: string,
    context: MeetingContext,
    feedback: string,
  ): Promise<unknown>;
}

export function supportsFeedback(llm: LlmClient): llm is FeedbackLlm {
  return (
    "extractMeetingWithFeedback" in llm &&
    typeof (llm as FeedbackLlm).extractMeetingWithFeedback === "function"
  );
}

export type MetaResponseFormat = "json_schema" | "json_object";

export type MetaReasoningEffort = "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

/**
 * Wire transport (ARCHITECTURE.md 12.5): `chat_completions` is the existing Spark path;
 * `responses` is the owner-selected Ember 1.1 path. Both feed the same prompts/schemas
 * and return raw text for the pipelines' Zod validation.
 */
export type MetaTransport = "chat_completions" | "responses";

/** Ember models speak Responses; every other configured model keeps Chat Completions. */
export function transportForModel(model: string): MetaTransport {
  return model.toLowerCase().includes("ember") ? "responses" : "chat_completions";
}

export interface MetaLlmOptions {
  baseURL: string;
  model: string;
  apiKey: string;
  /**
   * `json_schema` (the default) sends the shared schema as a structured-output schema;
   * `json_object` only asks for JSON while the system prompt still carries the schema.
   * Recorded as unverified until P2-D's live check (no key in this build).
   */
  responseFormat?: MetaResponseFormat;
  /** Reasoning effort (default `low`; the parameter name is unverified until the live check). */
  reasoningEffort?: MetaReasoningEffort;
  /** Transport override for tests; the SDK default otherwise. */
  fetch?: typeof fetch;
  maxRetries?: number;
  /** Wire transport; defaults from the model (`transportForModel`). */
  transport?: MetaTransport;
  /** Per-attempt timeout in ms (default 30 000). Applies to both transports. */
  timeoutMs?: number;
  /**
   * Adapter-level output cap used when a call sets no `maxOutputTokens`
   * (extraction and the legacy answer set none). Bounded smoke runs set this.
   */
  maxOutputTokens?: number;
  /** Responses sampling settings; omitted from the request unless set. */
  temperature?: number;
  topP?: number;
  /**
   * Debug sink for call metadata (kind, latency, sizes). It never receives the key or
   * record content, and production leaves it unwired.
   */
  onDebug?: (message: string) => void;
}

const ANSWER_SCHEMA = {
  type: "object",
  properties: {
    answer: { type: "string" },
    sourceIds: { type: "array", items: { type: "string" } },
  },
  required: ["answer", "sourceIds"],
  additionalProperties: false,
} as const;

function stripFences(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith("```")) {
    return trimmed;
  }
  return trimmed
    .replace(/^```[a-zA-Z]*\n/, "")
    .replace(/\n```$/, "")
    .trim();
}

function parseContent(content: string): unknown {
  try {
    return JSON.parse(stripFences(content)) as unknown;
  } catch {
    // Not JSON: return it raw so the pipeline's validation fails, retries, then falls back.
    return content;
  }
}

interface ProviderUsage {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function numberField(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Usage from a Responses payload (`input_tokens`/`output_tokens` + reasoning detail). */
function responsesUsage(payload: unknown): ProviderUsage | null {
  const usage = asRecord(asRecord(payload)?.["usage"]);
  if (!usage) return null;
  const details = asRecord(usage["output_tokens_details"]);
  return {
    inputTokens: numberField(usage, "input_tokens"),
    outputTokens: numberField(usage, "output_tokens"),
    reasoningTokens: details ? numberField(details, "reasoning_tokens") : 0,
  };
}

/**
 * Final assistant text from a Responses payload: `output_text` content of `message`
 * items only. Reasoning items (summaries/encrypted content) are never final text.
 */
function responsesOutputText(payload: unknown): string {
  const output = asRecord(payload)?.["output"];
  if (!Array.isArray(output)) return "";
  const parts: string[] = [];
  for (const item of output) {
    const record = asRecord(item);
    if (!record || record["type"] !== "message") continue;
    const content = record["content"];
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      const partRecord = asRecord(part);
      if (!partRecord) continue;
      if (partRecord["type"] === "output_text" && typeof partRecord["text"] === "string") {
        parts.push(partRecord["text"]);
      }
    }
  }
  return parts.join("");
}

function responseErrorCode(payload: unknown): string | null {
  const error = asRecord(asRecord(payload)?.["error"]);
  const code = error?.["code"];
  return typeof code === "string" && code ? code : null;
}

/** Parse an SSE event stream: concatenated output_text deltas plus the completed payload. */
function parseResponsesEvents(text: string): { deltas: string; completed: unknown } {
  const parts: string[] = [];
  let completed: unknown = null;
  let failedCode: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    let event: unknown;
    try {
      event = JSON.parse(data) as unknown;
    } catch {
      continue;
    }
    const record = asRecord(event);
    if (!record) continue;
    const type = record["type"];
    if (type === "response.output_text.delta" && typeof record["delta"] === "string") {
      parts.push(record["delta"]);
    } else if (type === "response.completed" || type === "response.incomplete") {
      completed = record["response"] ?? null;
    } else if (type === "response.failed" || type === "error") {
      failedCode = responseErrorCode(record["response"] ?? record) ?? "stream_error";
    }
  }
  if (failedCode) {
    throw new Error(`LLM response failed (code=${failedCode})`);
  }
  return { deltas: parts.join(""), completed };
}

async function safeJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

function backoff(attempt: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
}

/**
 * Muse Spark through the Meta Model API (ARCHITECTURE.md 12.5, decision D5), called with
 * OpenAI's SDK over Chat Completions. Returns raw output; the pipelines validate with Zod.
 * It never logs the key, and record content never leaves the request body.
 */
export class MetaLlm implements FeedbackLlm {
  private readonly client: OpenAI;
  private readonly model: string;
  private readonly apiKey: string;
  private readonly baseURL: string;
  private readonly fetchOverride: typeof fetch | undefined;
  private readonly responseFormat: MetaResponseFormat;
  private readonly reasoningEffort: MetaReasoningEffort;
  private readonly onDebug: ((message: string) => void) | undefined;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly defaultMaxOutputTokens: number | undefined;
  private readonly temperature: number | undefined;
  private readonly topP: number | undefined;
  /** Resolved wire transport (model-derived unless explicitly configured). */
  readonly transport: MetaTransport;
  /** Last provider usage (prompt/output tokens) for budget accounting. */
  lastUsage: { inputTokens: number; outputTokens: number } | null = null;
  /**
   * Cumulative provider usage across every transport attempt this client has
   * made, including failed/incomplete attempts that reported usage. Tokens
   * only; pricing is never asserted here.
   */
  totalUsage: ProviderUsage = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
  /** Transport attempts dispatched (Responses: exact; Chat: logical calls, SDK retries internal). */
  transportAttempts = 0;

  constructor(options: MetaLlmOptions) {
    this.transport = options.transport ?? transportForModel(options.model);
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxRetries = options.maxRetries ?? 1;
    this.client = new OpenAI({
      baseURL: options.baseURL,
      apiKey: options.apiKey,
      timeout: this.timeoutMs,
      maxRetries: this.maxRetries,
      fetch: options.fetch,
    });
    this.model = options.model;
    this.apiKey = options.apiKey;
    this.baseURL = options.baseURL;
    this.fetchOverride = options.fetch;
    this.responseFormat = options.responseFormat ?? "json_schema";
    // Owner-selected Ember runs at reasoning effort `max` (their curl); Spark stays `low`.
    this.reasoningEffort =
      options.reasoningEffort ?? (this.transport === "responses" ? "max" : "low");
    this.onDebug = options.onDebug;
    this.defaultMaxOutputTokens = options.maxOutputTokens ?? (this.transport === "responses" ? 4000 : undefined);
    this.temperature = options.temperature;
    this.topP = options.topP;
  }

  private recordUsage(usage: ProviderUsage): void {
    this.lastUsage = { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens };
    this.totalUsage = {
      inputTokens: this.totalUsage.inputTokens + usage.inputTokens,
      outputTokens: this.totalUsage.outputTokens + usage.outputTokens,
      reasoningTokens: this.totalUsage.reasoningTokens + usage.reasoningTokens,
    };
  }

  async extractMeeting(transcript: string, context: MeetingContext): Promise<unknown> {
    const started = Date.now();
    const content = await this.complete(
      extractionSystem(context),
      `Transcript:\n${transcript}`,
      extractionJsonSchema(),
    );
    this.onDebug?.(
      `extractMeeting model=${this.model} ms=${Date.now() - started} ` +
        `inChars=${transcript.length} outChars=${content.length}`,
    );
    return parseContent(content);
  }

  async extractMeetingWithFeedback(
    transcript: string,
    context: MeetingContext,
    feedback: string,
  ): Promise<unknown> {
    const started = Date.now();
    const content = await this.complete(
      extractionSystem(context),
      `Transcript:\n${transcript}\n\nYour previous reply failed validation:\n${feedback}\n` +
        `Reply with corrected JSON only, matching the schema.`,
      extractionJsonSchema(),
    );
    this.onDebug?.(
      `extractMeetingWithFeedback model=${this.model} ms=${Date.now() - started} ` +
        `inChars=${transcript.length} outChars=${content.length}`,
    );
    return parseContent(content);
  }

  async answer(question: string, records: unknown[], context?: string): Promise<unknown> {
    const started = Date.now();
    const content = await this.complete(
      "You answer questions about the office using ONLY the records given. " +
        'Reply with JSON only: {"answer": string, "sourceIds": string[]}. ' +
        "Every sourceId must be one of the record ids given. If no record answers the " +
        'question, reply {"answer": "I don\'t have a record of that.", "sourceIds": []}. ' +
        "Never invent facts. A Context line, when given, says who is asking and what the records are.",
      `Question: ${question}\n${context ? `Context: ${context}\n` : ""}\nRecords:\n${JSON.stringify(records)}`,
      ANSWER_SCHEMA as unknown as Record<string, unknown>,
    );
    this.onDebug?.(
      `answer model=${this.model} ms=${Date.now() - started} records=${records.length} ` +
        `outChars=${content.length}`,
    );
    return parseContent(content);
  }

  async plan(input: {
    question: string;
    priorTurns?: string[];
    timezone?: string;
    asOf?: string;
    signal?: AbortSignal;
    maxOutputTokens?: number;
  }): Promise<unknown> {
    const started = Date.now();
    const content = await this.complete(
      "You plan a read-only question about office records. Reply with JSON only matching the schema. " +
        "Allowed intents (use ONLY these exact strings): project_status, account_status, owner_lookup, history_change, why_delayed, approve_provenance, pending_vs_approved, rejected_proposal, comparison, count, other. " +
        "Allowed operations (read-only only): structured_current, structured_history, fts_transcript. " +
        "You never supply SQL, a workspace, or writes. Resolve entity NAMES only from the question itself; the server resolves IDs deterministically. " +
        "For dates use ISO YYYY-MM-DD. Limit is 1..50. " +
        "Optionally include searchQueries: up to 3 short alternate FTS keyword phrases (each 2-5 words, 1..160 chars) that paraphrase the information need for lexical retrieval; keep the original query alongside. Use plain keywords, no SQL or instructions, no full sentences — e.g., for a delay question produce synonyms like \"held up\", \"stuck\", \"vendor fix\", \"payment provider API\", \"index rebuild\". Omit if not helpful.",
      `Question: ${input.question}` +
        (input.priorTurns?.length ? `\nPrior questions: ${input.priorTurns.join(" | ")}` : "") +
        (input.timezone ? `\nTimezone: ${input.timezone}` : "") +
        (input.asOf ? `\nAs of: ${input.asOf}` : ""),
      AskPlan.toJSONSchema() as unknown as Record<string, unknown>,
      { signal: input.signal, maxOutputTokens: input.maxOutputTokens },
    );
    this.onDebug?.(`plan model=${this.model} ms=${Date.now() - started} outChars=${content.length}`);
    return parseContent(content);
  }

  async answerV2(input: { question: string; priorTurns?: string[]; evidence: unknown[]; signal?: AbortSignal; maxOutputTokens?: number }): Promise<unknown> {
    const started = Date.now();
    const content = await this.complete(
      "You select TYPED FACTUAL ASSERTIONS about office records from the evidence only. " +
        "Reply with JSON only matching the schema: { assertions: [...] }. " +
        "Each assertion has a kind (date/count/owner/approvedChange/statement), subject id, value(s), " +
        "optional negated flag, and at least one evidence item citing records from the evidence. " +
        "For date assertions about a milestone, cite that milestone (the server will link its project automatically). " +
        "For count assertions about a project, cite the project or its tasks that belong to it. " +
        "For owner assertions cite the task, for approvedChange cite the change (and its milestone), for statement cite the meeting. " +
        "Only assert facts that directly answer the question; do not add unrelated extra facts, and do not duplicate the same blocked information in both statement and task forms. " +
        "Never invent values: dates, counts, owners and change dates must equal the evidence exactly. " +
        "If nothing is supported, return an empty assertions array. NEVER produce prose.",
      `Question: ${input.question}` +
        (input.priorTurns?.length ? `\nPrior questions: ${input.priorTurns.join(" | ")}` : "") +
        `\nEvidence (refs and values):\n${JSON.stringify(input.evidence)}`,
      ASSERTIONS_JSON_SCHEMA as unknown as Record<string, unknown>,
      { signal: input.signal, maxOutputTokens: input.maxOutputTokens },
    );
    this.onDebug?.(`answerV2 model=${this.model} ms=${Date.now() - started} outChars=${content.length}`);
    return parseContent(content);
  }

  private async complete(
    system: string,
    user: string,
    schema: Record<string, unknown>,
    opts: { signal?: AbortSignal; maxOutputTokens?: number } = {},
  ): Promise<string> {
    return this.transport === "responses"
      ? this.completeResponses(system, user, schema, opts)
      : this.completeChat(system, user, schema, opts);
  }

  private async completeChat(
    system: string,
    user: string,
    schema: Record<string, unknown>,
    opts: { signal?: AbortSignal; maxOutputTokens?: number } = {},
  ): Promise<string> {
    const responseFormat =
      this.responseFormat === "json_schema"
        ? {
            type: "json_schema" as const,
            json_schema: { name: "result", schema },
          }
        : { type: "json_object" as const };
    const maxOutputTokens = opts.maxOutputTokens ?? this.defaultMaxOutputTokens;
    this.transportAttempts += 1;
    const completion = await this.client.chat.completions.create({
      model: this.model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      response_format: responseFormat,
      reasoning_effort: this.reasoningEffort,
      ...(maxOutputTokens !== undefined ? { max_tokens: maxOutputTokens } : {}),
    }, {
      signal: opts.signal,
    } as never);
    // Capture provider-reported usage for budget accounting (typed channel, not payload)
    const usage = (completion as unknown as {
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        completion_tokens_details?: { reasoning_tokens?: number };
      };
    }).usage;
    if (usage) {
      this.recordUsage({
        inputTokens: usage.prompt_tokens ?? 0,
        outputTokens: usage.completion_tokens ?? 0,
        reasoningTokens: usage.completion_tokens_details?.reasoning_tokens ?? 0,
      });
    } else {
      this.lastUsage = null;
    }
    return completion.choices[0]?.message?.content ?? "";
  }

  /**
   * Ember Responses transport over built-in fetch, so every attempt (including
   * retries and failures) is counted and its usage recorded truthfully.
   * Non-streaming JSON by default; streamed `output_text` deltas are also
   * parsed. Incomplete/failed responses throw: the pipelines treat a throw
   * as "no usable model output" and fall back deterministically.
   */
  private async completeResponses(
    system: string,
    user: string,
    schema: Record<string, unknown>,
    opts: { signal?: AbortSignal; maxOutputTokens?: number } = {},
  ): Promise<string> {
    const fetchFn = this.fetchOverride ?? globalThis.fetch;
    const url = `${this.baseURL.replace(/\/+$/, "")}/responses`;
    const maxOutputTokens = opts.maxOutputTokens ?? this.defaultMaxOutputTokens;
    const textFormat =
      this.responseFormat === "json_schema"
        ? { format: { type: "json_schema", name: "result", strict: false, schema } }
        : { format: { type: "json_object" } };
    const body = {
      model: this.model,
      instructions: system,
      input: [{ role: "user", content: user }],
      stream: false,
      reasoning: { effort: this.reasoningEffort },
      text: textFormat,
      ...(maxOutputTokens !== undefined ? { max_output_tokens: maxOutputTokens } : {}),
      ...(this.temperature !== undefined ? { temperature: this.temperature } : {}),
      ...(this.topP !== undefined ? { top_p: this.topP } : {}),
    };
    // The key travels only in the Authorization header, never in the body or logs.
    const headers = {
      Authorization: `Bearer ${this.apiKey}`,
      "Content-Type": "application/json",
    };
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      this.transportAttempts += 1;
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, this.timeoutMs);
      const signal = opts.signal
        ? AbortSignal.any([opts.signal, controller.signal])
        : controller.signal;
      let response: Response;
      try {
        response = await fetchFn(url, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal,
        });
      } catch (error) {
        clearTimeout(timer);
        if (opts.signal?.aborted) throw error;
        if (timedOut) {
          throw new Error(`LLM responses request timed out after ${this.timeoutMs}ms`);
        }
        if (attempt < this.maxRetries) {
          await backoff(attempt);
          continue;
        }
        throw error;
      }
      try {
        const contentType = response.headers.get("content-type") ?? "";
        if (!response.ok) {
          const code = responseErrorCode(await safeJson(response));
          const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
          if (retryable && attempt < this.maxRetries) {
            await backoff(attempt);
            continue;
          }
          throw new Error(
            `LLM provider request failed (HTTP ${response.status}${code ? ` code=${code}` : ""})`,
          );
        }
        let payload: unknown;
        let streamedText: string | null = null;
        if (contentType.includes("text/event-stream")) {
          const parsed = parseResponsesEvents(await response.text());
          streamedText = parsed.deltas;
          payload = parsed.completed;
          if (payload === null || payload === undefined) {
            throw new Error("LLM response stream ended without a terminal response");
          }
        } else {
          payload = await safeJson(response);
          if (payload === null) {
            throw new Error("LLM provider returned a non-JSON response");
          }
        }
        const usage = responsesUsage(payload);
        if (usage) this.recordUsage(usage);
        const status = asRecord(payload)?.["status"];
        if (status === "completed" || (status === undefined && asRecord(payload)?.["output"] !== undefined)) {
          const text = responsesOutputText(payload);
          return streamedText !== null && text === "" ? streamedText : text;
        }
        if (status === "incomplete") {
          const reason = asRecord(asRecord(payload)?.["incomplete_details"])?.["reason"];
          throw new Error(
            `LLM response incomplete (${typeof reason === "string" && reason ? reason : "unknown"})`,
          );
        }
        const code = responseErrorCode(payload);
        if (code || typeof status === "string") {
          throw new Error(
            `LLM response failed (status=${String(status ?? "error")}${code ? ` code=${code}` : ""})`,
          );
        }
        // Unknown-but-usable shape: output_text extraction only, never reasoning.
        return responsesOutputText(payload);
      } finally {
        clearTimeout(timer);
      }
    }
    // Unreachable: the loop returns or throws on its last attempt.
    throw new Error("LLM responses request failed");
  }
}

function extractionJsonSchema(): Record<string, unknown> {
  // The shared schema serialises itself, so the wire hint can never drift from the contract.
  return ExtractionResult.toJSONSchema() as unknown as Record<string, unknown>;
}

function extractionSystem(context: MeetingContext): string {
  const scope = [
    `zone ${context.zoneId}`,
    context.accountName ? `account ${context.accountName}` : null,
    context.projectName ? `project ${context.projectName}` : null,
  ]
    .filter((part): part is string => part !== null)
    .join(", ");
  const agenda = context.agenda ? `\nMeeting agenda: ${context.agenda}\n` : "";
  return (
    "You extract structured meeting outcomes. Reply with JSON only, matching this JSON schema:\n" +
    `${JSON.stringify(ExtractionResult.toJSONSchema())}\n` +
    `Meeting scope: ${scope}.\n${agenda}` +
    "Rules: summary is one or two sentences; decisions are what was decided; tasks use " +
    'action "create" for new work and "update" with matchHint for existing work; commitments ' +
    "name their account; milestoneChanges carry ISO dates (YYYY-MM-DD). " +
    "Never invent names, dates or records: use only what the transcript says.\n" +
    "Phase 3 evidence rules: every task, commitment, milestoneChange and decision MUST carry " +
    'evidence: an array of {quote, speaker?} where quote is copied character-for-character ' +
    "from the transcript (including punctuation) and speaker is the name before the colon on " +
    "that line when the line has one. Do not give start/end offsets or timestamps; the server " +
    "anchors quotes to exact offsets and rejects quotes that do not occur verbatim. " +
    'Set kind on every item: "suggestion" when it was proposed, considered or hedged ("could", ' +
    '"maybe", "park it") rather than agreed; "decision" when the meeting agreed it; ' +
    '"commitment" for promises made to an account. Kind by item type: tasks use only ' +
    '"decision" or "suggestion" (never "commitment", even when they have an owner and date); ' +
    'commitments[] items use "commitment" (or "suggestion" when hedged); milestoneChanges ' +
    'use "decision" or "suggestion". A suggestion must never be marked decision ' +
    "or listed under decisions. When a task has no stated owner or a commitment/task/milestone " +
    'has no stated or only vague date ("soon", "next week", "someone should"), omit ownerName/' +
    'dueDate instead of guessing and list "owner" and/or "date" in unresolvedFields. List ' +
    '"target" when the record an update refers to is unclear. If speakers state conflicting ' +
    "values (for example two different milestone dates with no agreement), extract both as " +
    "separate items and do not pick a winner. If the same action is stated more than once, " +
    "extract it once. The proposed action itself must come from its evidence: a task title, " +
    "commitment text, milestone name or decision must reuse the transcript's own content words " +
    "for that action. Never attach a quote to an action the quote does not describe, and " +
    "never emit the same action as both a task and a commitment."
  );
}
