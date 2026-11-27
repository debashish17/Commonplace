import { describe, expect, it } from "vitest";
import { FakeEmbeddingClient, cosine } from "../embeddings/provider.js";

describe("fake embedder (plumbing only)", () => {
  it("is deterministic and versioned", async () => {
    const client = new FakeEmbeddingClient({ providerKey: "fake/hash-1", dimension: 8, model: "fake" });
    const a = await client.embed(["hello world"]);
    const b = await client.embed(["hello world"]);
    expect(a).toEqual(b);
    expect(a[0]!.length).toBe(8);
    expect(cosine(a[0]!, a[0]!)).toBeCloseTo(1);
  });
});
