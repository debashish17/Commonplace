import { describe, expect, it } from "vitest";
import { MetaLlm } from "./meta.js";

interface CapturedRequest {
  url: string;
  body: Record<string, unknown>;
  authorization: string | null;
}

const USAGE = {
  input_tokens: 10,
  output_tokens: 20,
  total_tokens: 30,
  output_tokens_details: { reasoning_tokens: 5 },
};

function completedResponse(text: string, usage: unknown = USAGE): Response {
  return new Response(
    JSON.stringify({
      id: "resp_test",
      object: "response",
      status: "completed",
      model: "muse-ember-1.1",
      output: [
        { type: "reasoning", summary: [{ type: "summary_text", text: "THINKING OUT LOUD" }] },
        {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text, annotations: [] }],
        },
      ],
      usage,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function stubFetch(
  respond: (call: number) => Response | Promise<Response>,
  captured: CapturedRequest[],
): typeof fetch {
  let calls = 0;
  return async (...args: Parameters<typeof fetch>): Promise<Response> => {
    const [url, init] = args;
    calls += 1;
    captured.push({
      url: String(url),
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      authorization: new Headers(init?.headers).get("authorization"),
    });
    return respond(calls);
  };
}

const OPTIONS = {
  baseURL: "https://api.meta.ai/v1",
  model: "muse-ember-1.1",
  apiKey: "secret-key",
  transport: "responses" as const,
  maxRetries: 0,
};

describe("MetaLlm Responses transport (Ember)", () => {
  it("posts to /responses with instructions/input and parses only output_text, never reasoning", async () => {
    const captured: CapturedRequest[] = [];
    const llm = new MetaLlm({
      ...OPTIONS,
      fetch: stubFetch(() => completedResponse('{"summary":"s"}'), captured),
    });
    await expect(
      llm.extractMeeting("Maya: hi", { zoneId: "acme_room" }),
    ).resolves.toEqual({ summary: "s" });
    expect(captured).toHaveLength(1);
    expect(captured[0].url).toBe("https://api.meta.ai/v1/responses");
    const body = captured[0].body;
    expect(body["model"]).toBe("muse-ember-1.1");
    expect(body["instructions"]).toContain("Reply with JSON only");
    const input = body["input"] as { role: string; content: string }[];
    expect(input[0].role).toBe("user");
    expect(input[0].content).toContain("Maya: hi");
    const format = (body["text"] as { format: Record<string, unknown> }).format;
    expect(format["type"]).toBe("json_schema");
    expect(JSON.stringify(format["schema"])).toContain("milestoneChanges");
    // Owner curl settings are the Responses defaults wired through env/factory.
    expect(body["reasoning"]).toEqual({ effort: "max" });
    expect(captured[0].authorization).toBe("Bearer secret-key");
    expect(JSON.stringify(body)).not.toContain("secret-key");
    expect(llm.lastUsage).toEqual({ inputTokens: 10, outputTokens: 20 });
    expect(llm.totalUsage).toEqual({ inputTokens: 10, outputTokens: 20, reasoningTokens: 5 });
    expect(llm.transportAttempts).toBe(1);
  });

  it("never returns reasoning text as the final JSON when no message item exists", async () => {
    const captured: CapturedRequest[] = [];
    const llm = new MetaLlm({
      ...OPTIONS,
      fetch: stubFetch(
        () =>
          new Response(
            JSON.stringify({
              status: "completed",
              output: [{ type: "reasoning", summary: [{ type: "summary_text", text: "THINKING" }] }],
              usage: USAGE,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        captured,
      ),
    });
    await expect(llm.extractMeeting("Maya: hi", { zoneId: "acme_room" })).resolves.toBe("");
  });

  it("forwards maxOutputTokens to max_output_tokens on plan and answerV2", async () => {
    const captured: CapturedRequest[] = [];
    const llm = new MetaLlm({
      ...OPTIONS,
      fetch: stubFetch(() => completedResponse("{}"), captured),
    });
    await llm.plan({ question: "status?", maxOutputTokens: 777 });
    await llm.answerV2({ question: "status?", evidence: [], maxOutputTokens: 888 });
    expect(captured[0].body["max_output_tokens"]).toBe(777);
    expect(captured[1].body["max_output_tokens"]).toBe(888);
    const instructions = captured[1].body["instructions"] as string;
    expect(instructions).toContain("TYPED FACTUAL ASSERTIONS");
  });

  it("bounds output through the adapter default when a call sets no cap", async () => {
    const captured: CapturedRequest[] = [];
    const llm = new MetaLlm({
      ...OPTIONS,
      maxOutputTokens: 4000,
      fetch: stubFetch(() => completedResponse("{}"), captured),
    });
    await llm.extractMeeting("Maya: hi", { zoneId: "acme_room" });
    expect(captured[0].body["max_output_tokens"]).toBe(4000);
  });

  it("forwards the caller's AbortSignal and stops without retrying", async () => {
    const controller = new AbortController();
    const signalAware = new MetaLlm({
      ...OPTIONS,
      fetch: async (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    });
    const pending = signalAware.plan({ question: "status?", signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(signalAware.transportAttempts).toBe(1);
  });

  it("times out a hung request at the configured bound", async () => {
    const llm = new MetaLlm({
      ...OPTIONS,
      timeoutMs: 20,
      fetch: async (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    });
    await expect(llm.plan({ question: "status?" })).rejects.toThrow(/timed out/);
    expect(llm.transportAttempts).toBe(1);
  });

  it("treats an incomplete response as failure but still records its usage", async () => {
    const captured: CapturedRequest[] = [];
    const llm = new MetaLlm({
      ...OPTIONS,
      fetch: stubFetch(
        () =>
          new Response(
            JSON.stringify({
              status: "incomplete",
              incomplete_details: { reason: "max_output_tokens" },
              output: [
                { type: "message", content: [{ type: "output_text", text: '{"sum' }] },
              ],
              usage: USAGE,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        captured,
      ),
    });
    await expect(llm.extractMeeting("Maya: hi", { zoneId: "acme_room" })).rejects.toThrow(
      /incomplete.*max_output_tokens/,
    );
    expect(llm.lastUsage).toEqual({ inputTokens: 10, outputTokens: 20 });
    expect(llm.totalUsage.reasoningTokens).toBe(5);
    expect(llm.transportAttempts).toBe(1);
  });

  it("surfaces provider errors by status/code and does not retry a 400", async () => {
    const captured: CapturedRequest[] = [];
    const llm = new MetaLlm({
      ...OPTIONS,
      maxRetries: 1,
      fetch: stubFetch(
        () =>
          new Response(
            JSON.stringify({
              error: { code: "invalid_params", type: "invalid_request_error", message: "nope" },
            }),
            { status: 400, headers: { "content-type": "application/json" } },
          ),
        captured,
      ),
    });
    await expect(llm.answer("status?", [])).rejects.toThrow(/HTTP 400/);
    expect(captured).toHaveLength(1);
    expect(llm.transportAttempts).toBe(1);
  });

  it("retries a transient 500 once and counts both transport attempts", async () => {
    const captured: CapturedRequest[] = [];
    const llm = new MetaLlm({
      ...OPTIONS,
      maxRetries: 1,
      fetch: stubFetch(
        (call) =>
          call === 1
            ? new Response(JSON.stringify({ error: { code: "server_error" } }), { status: 500 })
            : completedResponse('{"answer":"a","sourceIds":[]}'),
        captured,
      ),
    });
    await expect(llm.answer("status?", [])).resolves.toEqual({ answer: "a", sourceIds: [] });
    expect(llm.transportAttempts).toBe(2);
    expect(captured).toHaveLength(2);
  });

  it("parses streamed output_text deltas when the provider returns events", async () => {
    const captured: CapturedRequest[] = [];
    const sse = [
      'data: {"type":"response.created","response":{"status":"in_progress"}}',
      'data: {"type":"response.output_text.delta","delta":"{\\"summary\\":\\"s\\""}',
      'data: {"type":"response.output_text.delta","delta":"}"}',
      `data: ${JSON.stringify({ type: "response.completed", response: { status: "completed", usage: USAGE } })}`,
      "",
    ].join("\n");
    const llm = new MetaLlm({
      ...OPTIONS,
      fetch: stubFetch(
        () =>
          new Response(sse, {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          }),
        captured,
      ),
    });
    const out = await llm.extractMeeting("Maya: hi", { zoneId: "acme_room" });
    // Deltas are concatenated in order; the completed payload carries no message text here.
    expect(out).toEqual({ summary: "s" });
  });

  it("times out while reading the body after headers arrive", async () => {
    let aborted = false;
    const llm = new MetaLlm({
      ...OPTIONS, timeoutMs: 20, maxRetries: 0,
      fetch: async (_url, init) => new Response(new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener("abort", () => {
            aborted = true;
            controller.error(new Error("body aborted"));
          });
        },
      }), { headers: { "content-type": "application/json" } }),
    });
    await expect(llm.answer("status?", [])).rejects.toThrow();
    expect(aborted).toBe(true);
  });

  it("rejects streamed JSON without a completed terminal response", async () => {
    const llm = new MetaLlm({ ...OPTIONS, fetch: async () => new Response(
      'data: {"type":"response.output_text.delta","delta":"{}"}\n',
      { headers: { "content-type": "text/event-stream" } },
    ) });
    await expect(llm.answer("status?", [])).rejects.toThrow(/terminal response/);
  });

  it("sends extraction feedback and legacy answer context through the same transport", async () => {
    const captured: CapturedRequest[] = [];
    const llm = new MetaLlm({
      ...OPTIONS,
      fetch: stubFetch(() => completedResponse("{}"), captured),
    });
    await llm.extractMeetingWithFeedback("Maya: hi", { zoneId: "acme_room" }, "summary: Required");
    const feedbackInput = (captured[0].body["input"] as { content: string }[])[0].content;
    expect(feedbackInput).toContain("summary: Required");
    expect(feedbackInput).toContain("Maya: hi");
    await llm.answer("What does my day look like?", [{ id: "t1" }], "Asked by Maya.");
    const answerInput = (captured[1].body["input"] as { content: string }[])[0].content;
    expect(answerInput).toContain("What does my day look like?");
    expect(answerInput).toContain("Asked by Maya.");
    expect(answerInput).toContain('"id":"t1"');
  });
});
