import { describe, expect, it } from "vitest";
import { embedderFromEnv, hashEmbedder, terms } from "./embed.js";

const cos = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);

describe("embeddings (switchable)", () => {
  it("the offline embedder is deterministic, unit length, and closer for shared words", async () => {
    const e = hashEmbedder();
    const [a, b, c, a2] = await e.embed(["We promised Acme a launch plan", "promises to Acme", "Globex data migration", "We promised Acme a launch plan"], "passage");
    expect(a).toEqual(a2);
    expect(Math.abs(Math.hypot(...a) - 1)).toBeLessThan(1e-9);
    expect(cos(a, b)).toBeGreaterThan(cos(a, c));
    expect(terms("What did we promise Acme's team?")).toEqual(["promise", "acme", "team"]);
  });

  it("uses an OpenAI-compatible /embeddings endpoint when configured, else the offline one", async () => {
    expect(embedderFromEnv({} as NodeJS.ProcessEnv).model).toBe("hash-256");
    let sent: Record<string, unknown> = {};
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }] }));
    }) as unknown as typeof fetch;
    const e = embedderFromEnv({ EMBED_BASE_URL: "https://x/v1", EMBED_MODEL: "nv-embed", EMBED_API_KEY: "k", EMBED_INPUT_TYPES: "1" } as NodeJS.ProcessEnv, fetchImpl);
    expect(await e.embed(["a", "b"], "query")).toEqual([[1, 0], [0, 1]]);
    expect(sent).toEqual({ model: "nv-embed", input: ["a", "b"], input_type: "query" });
  });
});
