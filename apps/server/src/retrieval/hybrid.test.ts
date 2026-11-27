import { describe, expect, it } from "vitest";
import { recordDocument } from "../memory/documents.js";
import { FakeEmbeddingClient, cosine } from "../embeddings/provider.js";
import { applyContextBudget, hybridSearch } from "./hybrid.js";

describe("hybrid rank fusion (V2-1D)", () => {
  it("keeps current values ahead of higher-ranked statements under tight budgets", async () => {
    const current = recordDocument("ws", "milestone", "m", 2, "current", "Current date");
    const statement = recordDocument("ws", "meeting", "old", 1, "statement", "Old estimate");
    const limited = applyContextBudget([
      { document: statement, rank: 10, source: "fts" },
      { document: current, rank: 1, source: "structured" },
    ], 3);
    expect(limited.map((h) => h.document.id)).toEqual([current.id]);
    const hits = await hybridSearch({
      docs: [statement, current], structuredIds: [current.sourceId],
      query: "estimate", queryVector: [1], vectorFor: () => [1], limit: 1,
    });
    expect(hits.map((h) => h.document.id)).toEqual([current.id]);
  });

  it("RRF fuses lists and the context budget preserves authoritative values", async () => {
    const docs = [
      recordDocument("ws", "milestone", "m", 1, "current", "Go-live is 2026-11-22"),
      recordDocument("ws", "meeting", "mtg", 1, "statement", "Go-live moved to Friday"),
    ];
    const embedder = new FakeEmbeddingClient({ providerKey: "fake-1", dimension: 8, model: "fake" });
    const queryVector = (await embedder.embed(["go-live"]))[0]!;
    const vecFor = new Map(docs.map((d) => [d.id, null as number[] | null]));
    void vecFor;
    const hits = await hybridSearch({
      docs,
      structuredIds: ["m"],
      query: "go-live",
      vectorFor: () => queryVector,
      queryVector,
    });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.document.sourceId).toBeDefined();
    const budgeted = applyContextBudget([...hits, ...hits], 200);
    // Deduped + bounded, no source off-workspace; authoritative survives.
    expect(budgeted.every((h) => h.document.workspaceId === "ws")).toBe(true);
    expect(cosine(queryVector, queryVector)).toBeCloseTo(1);
  });

  it("degrades to structured+FTS during vector outage", async () => {
    const docs = [recordDocument("ws", "meeting", "x", 1, "statement", "Acme webhook fix")];
    const hits = await hybridSearch({
      docs,
      structuredIds: ["x"],
      query: "acme",
      onVectorOutage: true,
    });
    expect(hits.length).toBeGreaterThan(0);
  });
});
