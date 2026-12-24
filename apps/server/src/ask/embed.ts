/**
 * Embeddings behind one interface (M6, Q36): a provider turns texts into vectors. The default is
 * a deterministic hashed bag of words that needs no network or key, so search and tests always
 * work; any OpenAI-compatible /embeddings endpoint (NVIDIA Nemotron on build.nvidia.com, OpenAI,
 * a local server) plugs in through env. Texts and keys are never logged.
 *
 *   EMBED_BASE_URL=https://…/v1   EMBED_MODEL=…   EMBED_API_KEY=…
 *   EMBED_INPUT_TYPES=1   (send input_type query/passage, as NVIDIA's retrieval models expect)
 */
export type Purpose = "query" | "passage";
export interface Embedder {
  /** Stored with each vector; only vectors of the same model are compared. */
  readonly model: string;
  embed(texts: string[], purpose: Purpose): Promise<number[][]>;
}

const STOP = new Set("a an and are as at be by did do does for from had has have how i in is it its of on or our s that the their them they this to was we were what when where which who whom why will with you your".split(" "));

/** Lowercase words, crude stems, stopwords out: shared by the hash embedder and its tests. */
export function terms(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((w) => !STOP.has(w))
    .map((w) => w.replace(/(?:ing|ed|es|s)$/, "") || w);
}

function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

export function hashEmbedder(dim = 256): Embedder {
  return {
    model: `hash-${dim}`,
    async embed(texts) {
      return texts.map((text) => {
        const v = new Array<number>(dim).fill(0);
        const ws = terms(text);
        const feats = [...ws, ...ws.slice(1).map((w, i) => `${ws[i]} ${w}`)];
        for (const f of feats) {
          const h = fnv(f);
          v[h % dim] += h & 0x80000000 ? -1 : 1;
        }
        const norm = Math.hypot(...v) || 1;
        return v.map((x) => x / norm);
      });
    },
  };
}

export function embedderFromEnv(env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): Embedder {
  const baseUrl = env.EMBED_BASE_URL?.trim().replace(/\/+$/, "");
  const model = env.EMBED_MODEL?.trim();
  const apiKey = env.EMBED_API_KEY?.trim();
  if (!baseUrl || !model || !apiKey) return hashEmbedder();
  const inputTypes = env.EMBED_INPUT_TYPES?.trim() === "1";
  return {
    model,
    async embed(texts, purpose) {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += 64) {
        const res = await fetchImpl(`${baseUrl}/embeddings`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({ model, input: texts.slice(i, i + 64), ...(inputTypes ? { input_type: purpose } : {}) }),
          // Somebody waits for a query; keyword search answers without it.
          signal: AbortSignal.timeout(purpose === "query" ? 4_000 : 30_000),
        });
        if (!res.ok) throw new Error(`embedding call failed: HTTP ${res.status}`);
        const body = (await res.json()) as { data?: { index: number; embedding: number[] }[] };
        const data = [...(body.data ?? [])].sort((a, b) => a.index - b.index);
        if (data.length !== Math.min(64, texts.length - i)) throw new Error("embedding answer has the wrong length");
        out.push(...data.map((d) => d.embedding));
      }
      return out;
    },
  };
}

/** pgvector's text form. */
export const vectorLiteral = (v: number[]): string => `[${v.map((x) => (Number.isFinite(x) ? x : 0)).join(",")}]`;
