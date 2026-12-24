import { FIXTURE, type LlmClient } from "./llm.js";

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
    timeoutMs: 60_000,
  }, fetchImpl);
}

export function openAiCompatible(cfg: OpenAiEnv, fetchImpl: typeof fetch = fetch): LlmClient {
  const post = async (path: string, body: unknown): Promise<unknown> => {
    const res = await fetchImpl(`${cfg.baseUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
    if (!res.ok) throw new Error(`model call failed: HTTP ${res.status}`);
    return res.json();
  };
  return {
    name: `openai-compatible:${cfg.model}`,
    async completeJson(system, user) {
      if (cfg.transport === "responses") {
        const out = (await post("/responses", {
          model: cfg.model,
          input: [{ role: "system", content: system }, { role: "user", content: user }],
          text: { format: { type: "json_object" } },
          ...(cfg.effort ? { reasoning: { effort: cfg.effort } } : {}),
        })) as { output_text?: string; output?: { content?: { type: string; text?: string }[] }[] };
        const text = out.output_text ?? out.output?.flatMap((o) => o.content ?? []).find((c) => c.type === "output_text")?.text;
        if (!text) throw new Error("no text in the model answer");
        return text;
      }
      const out = (await post("/chat/completions", {
        model: cfg.model,
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
        response_format: { type: "json_object" },
        ...(cfg.effort ? { reasoning_effort: cfg.effort } : {}),
      })) as { choices?: { message?: { content?: string } }[] };
      const text = out.choices?.[0]?.message?.content;
      if (!text) throw new Error("no text in the model answer");
      return text;
    },
  };
}
