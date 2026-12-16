import { createHash } from "node:crypto";
import type { EmbeddingClient, EmbeddingConfig } from "../llm/types.js";

/**
 * Deterministic fake embedder ( plumbing only, Phase 1D.2).
 * Every vector is derived from content hash, so replay is idempotent.
 * No network, no spend, no semantic-quality claim — a real provider
 * replaces this behind `EmbeddingClient` once authorised.
 */
export class FakeEmbeddingClient implements EmbeddingClient {
  readonly providerKey: string;

  constructor(config: EmbeddingConfig) {
    this.providerKey = config.providerKey;
    this.config = config;
  }

  private readonly config: EmbeddingConfig;

  async embed(texts: string[]): Promise<number[][]> {
    const dim = Math.max(1, this.config.dimension);
    return texts.map((text) => {
      const hash = createHash("sha256").update(text).digest();
      const vec: number[] = [];
      for (let i = 0; i < dim; i += 1) {
        vec.push(hash[i % hash.length]! / 255);
      }
      return vec;
    });
  }
}

/** Cosine similarity in [0,1] for the fake vectors. */
export function cosine(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i += 1) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
