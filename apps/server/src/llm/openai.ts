import { FIXTURE, type CallOptions, type LlmClient } from "./llm.js";

/**
 * Any OpenAI-compatible endpoint, by `fetch` (no SDK): Chat Completions by default, or the
 * Responses API with LLM_TRANSPORT=responses. Settings come from env; nothing is logged.
 *
 *   LLM_PROVIDER=openai   (anything but "fixture"; unset with no key means the fixture)
 *   LLM_BASE_URL=https://…/v1   LLM_MODEL=…   LLM_API_KEY=…
 *   LLM_TRANSPORT=chat|responses   LLM_REASONING_EFFORT=low|medium|high (optional)
 */
export type OpenAiEnv = { baseUrl: string; model: string; apiKey: string; transport: "chat" | "responses"; effort: string | null; timeoutMs: number };

export function llmFromEnv(env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): LlmClient {
  const provider = env.LLM_PROVIDER?.trim().toLowerCase();
  const apiKey = env.LLM_API_KEY?.trim();
  const baseUrl = env.LLM_BASE_URL?.trim().replace(/\/+$/, "");
  const model = env.LLM_MODEL?.trim();
  if (provider === "fixture" || !apiKey || !baseUrl || !model) return FIXTURE;
  return openAiCompatible({
    baseUrl,
    model,
    apiKey,
    transport: env.LLM_TRANSPORT?.trim() === "responses" ? "responses" : "chat",
    effort: env.LLM_REASONING_EFFORT?.trim() || null,
    timeoutMs: 30_000,
  }, fetchImpl);
}

export function openAiCompatible(cfg: OpenAiEnv, fetchImpl: typeof fetch = fetch): LlmClient {
  const post = async (path: string, body: unknown, timeoutMs = cfg.timeoutMs): Promise<unknown> => {
    const res = await fetchImpl(`${cfg.baseUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`model call failed: HTTP ${res.status}`);
    return res.json();
  };
  // Chat Completions and the Responses API name the same two counts differently.
  type Tokens = { usage?: { prompt_tokens?: number; completion_tokens?: number; input_tokens?: number; output_tokens?: number } };
  const count = (out: Tokens, options?: CallOptions) =>
    options?.onTokens?.({ input: out.usage?.prompt_tokens ?? out.usage?.input_tokens ?? 0, output: out.usage?.completion_tokens ?? out.usage?.output_tokens ?? 0 });
  return {
    name: `openai-compatible:${cfg.model}`,
    async completeJson(system, user, options) {
      if (cfg.transport === "responses") {
        const out = (await post("/responses", {
          model: cfg.model,
          input: [{ role: "system", content: system }, { role: "user", content: user }],
          text: { format: { type: "json_object" } },
          ...(cfg.effort ? { reasoning: { effort: cfg.effort } } : {}),
        }, options?.timeoutMs)) as Tokens & { output_text?: string; output?: { phase?: string; content?: { type: string; text?: string }[] }[] };
        count(out, options);
        // One answer can hold several messages: "commentary" says what comes next, the last one is the answer.
        const said = (out.output ?? []).filter((o) => o.phase !== "commentary").map((o) => (o.content ?? []).filter((c) => c.type === "output_text").map((c) => c.text ?? "").join("")).filter(Boolean);
        const text = said.at(-1) ?? out.output_text;
        if (!text) throw new Error("no text in the model answer");
        return text;
      }
      const out = (await post("/chat/completions", {
        model: cfg.model,
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
        response_format: { type: "json_object" },
        ...(cfg.effort ? { reasoning_effort: cfg.effort } : {}),
      }, options?.timeoutMs)) as Tokens & { choices?: { message?: { content?: string } }[] };
      count(out, options);
      const text = out.choices?.[0]?.message?.content;
      if (!text) throw new Error("no text in the model answer");
      return text;
    },
  };
}
