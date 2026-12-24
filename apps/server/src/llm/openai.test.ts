import { describe, expect, it } from "vitest";
import { FIXTURE } from "./llm.js";
import { llmFromEnv } from "./openai.js";

const env = { LLM_API_KEY: "test-key", LLM_BASE_URL: "https://llm.example/v1/", LLM_MODEL: "m-1" } as NodeJS.ProcessEnv;

function stub(body: unknown, status = 200) {
  const seen: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { seen, fetchImpl };
}

describe("llmFromEnv (switchable providers)", () => {
  it("uses the offline fixture without a key, or when asked to", () => {
    expect(llmFromEnv({} as NodeJS.ProcessEnv)).toBe(FIXTURE);
    expect(llmFromEnv({ ...env, LLM_PROVIDER: "fixture" })).toBe(FIXTURE);
  });

  it("calls Chat Completions on an OpenAI-compatible endpoint for JSON", async () => {
    const { seen, fetchImpl } = stub({ choices: [{ message: { content: "{\"ok\":true}" } }], usage: { prompt_tokens: 12, completion_tokens: 3 } });
    const llm = llmFromEnv(env, fetchImpl);
    expect(llm.name).toBe("openai-compatible:m-1");
    expect(await llm.completeJson("sys", "user")).toBe("{\"ok\":true}");
    expect(seen[0].url).toBe("https://llm.example/v1/chat/completions");
    const sent = JSON.parse(String(seen[0].init.body));
    expect(sent).toMatchObject({ model: "m-1", response_format: { type: "json_object" } });
    expect((seen[0].init.headers as Record<string, string>).authorization).toBe("Bearer test-key");
    const used: unknown[] = [];
    await llm.completeJson("sys", "user", { onTokens: (t) => used.push(t) });
    expect(used).toEqual([{ input: 12, output: 3 }]);
  });

  it("speaks the Responses API when configured, and fails on HTTP errors", async () => {
    const ok = stub({ output: [{ content: [{ type: "output_text", text: "{}" }] }] });
    expect(await llmFromEnv({ ...env, LLM_TRANSPORT: "responses" }, ok.fetchImpl).completeJson("s", "u")).toBe("{}");
    expect(ok.seen[0].url).toBe("https://llm.example/v1/responses");
    // What a model says before it answers is not the answer (REVIEW.md R22).
    const text = (t: string) => ({ content: [{ type: "output_text", text: t }] });
    const chatty = stub({ output: [{ type: "reasoning" }, { type: "message", phase: "commentary", ...text("I'll look that up.") }, { type: "message", ...text('{"a":1}') }] });
    expect(await llmFromEnv({ ...env, LLM_TRANSPORT: "responses" }, chatty.fetchImpl).completeJson("s", "u")).toBe('{"a":1}');
    const down = stub({ error: "x" }, 503);
    await expect(llmFromEnv(env, down.fetchImpl).completeJson("s", "u")).rejects.toThrow(/HTTP 503/);
  });
});
