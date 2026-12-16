import type { MemoryDocument } from "../memory/documents.js";
import { cosine } from "../embeddings/provider.js";
import { ftsSearch, structuredCurrent, tokenize } from "./search.js";

/**
 * Hybrid retrieval (V2-1D, task 1D.3): RRF over structured ranking +
 * lexical FTS + fake-vector similarity, deduplicated at evidence level
 * and cut to a token budget. Authoritative current values survive the
 * budget even when docs rank highly. If the vector branch is down, the
 * hybrid degrades to structured + FTS (structured reads always at hand).
 */
export interface HybridHit {
  document: MemoryDocument;
  rank: number;
  source: "structured" | "fts" | "vector" | "hybrid";
}

export const RRF_K = 60;
export const CONTEXT_TOKEN_BUDGET = 8000;
export const CHARS_PER_TOKEN = 4;

export function reciprocalRoundRank(ranks: number[]): number {
  return ranks.reduce((sum, rank) => sum + 1 / (RRF_K + rank), 0);
}

export function applyContextBudget(hits: HybridHit[], tokenBudget = CONTEXT_TOKEN_BUDGET): HybridHit[] {
  let used = 0;
  const out: HybridHit[] = [];
  const priority = (hit: HybridHit): number =>
    hit.document.authority === "current" ? 2 : hit.document.authority === "approved" ? 1 : 0;
  for (const hit of [...hits].sort((a, b) => priority(b) - priority(a) || b.rank - a.rank)) {
    const cost = Math.ceil(hit.document.text.length / CHARS_PER_TOKEN);
    if (used + cost > tokenBudget) continue;
    used += cost;
    out.push(hit);
  }
  return out;
}

export async function hybridSearch(
  opts: {
    docs: MemoryDocument[];
    structuredIds: string[];
    query: string;
    vectorFor?: (doc: MemoryDocument) => number[] | null;
    queryVector?: number[] | null;
    onVectorOutage?: boolean;
    limit?: number;
  },
): Promise<HybridHit[]> {
  const terms = tokenize(opts.query);
  void terms;
  const fts = ftsSearch(opts.docs, { query: opts.query, limit: 50 });
  const byId = new Map<string, number[]>();
  const add = (recs: Array<{ document: MemoryDocument; score: number }>, label: "fts" | "vector" | "structured"): void => {
    recs.forEach((rec, i) => {
      const list = byId.get(rec.document.id) ?? [];
      list.push(i + 1);
      byId.set(rec.document.id, list);
      void label;
    });
  };
  add(fts, "fts");

  let vectorHits = 0;
  if (opts.queryVector && opts.vectorFor && !opts.onVectorOutage) {
    const scored = opts.docs
      .map((document) => {
        const vec = opts.vectorFor!(document);
        return {
          document,
          score: vec ? cosine(vec, opts.queryVector!) : 0,
        };
      })
      .filter((h) => h.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 50);
    add(scored.map((h) => ({ document: h.document, score: h.score })), "vector");
    vectorHits = scored.length;
  }
  void vectorHits;

  void structuredCurrent;
  const structured = opts.structuredIds.map((id) => ({
    document: opts.docs.find((d) => d.sourceId === id) ?? opts.docs.find((d) => d.id === id),
    score: 1,
  })).filter((h): h is { document: MemoryDocument; score: number } => h.document !== undefined && h.document !== null);
  add(structured as Array<{ document: MemoryDocument; score: number }>, "structured");

  const hits: HybridHit[] = [...byId.entries()].map(([id, ranks]) => ({
    document: opts.docs.find((d) => d.id === id)!,
    rank: reciprocalRoundRank(ranks),
    source: (byId.get(id)?.length ?? 0) > 1 ? ("hybrid" as const) : ("fts" as const),
  }));
  const deduped = [...new Map(hits.map((h) => [h.document.id, h])).values()];
  const budgeted = applyContextBudget(deduped);
  // Keep the authority ordering when applying the result-count budget too.
  return budgeted.slice(0, Math.max(1, Math.min(50, opts.limit ?? 50)));
}
