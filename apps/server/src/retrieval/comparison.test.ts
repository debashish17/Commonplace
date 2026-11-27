import { describe, expect, it } from "vitest";
import { createInMemoryRepo } from "../db/repo.js";
import { createInMemoryMemoryStore } from "../memory/store.js";
import { FakeEmbeddingClient } from "../embeddings/provider.js";
import { hybridSearch } from "./hybrid.js";
import { compareVariants, ingestMeeting } from "./compare.js";
import type { AuthClaims } from "@office/shared";
import { WORKSPACE_ID, DEMO_PROJECT } from "@office/shared";

const CLAIMS: AuthClaims = { userId: "dev-maya", name: "Maya", workspaceId: WORKSPACE_ID };

describe("original vs structured vs FTS vs hybrid comparison (frozen sources)", () => {
  it("publishes comparable in-memory variant counts without claiming quality", async () => {
    const repo = createInMemoryRepo();
    const store = createInMemoryMemoryStore();
    const meeting = await repo.createMeeting(CLAIMS, {
      zoneId: "acme_room",
      transcript: "Go-live moves to Friday. Webhook reassigned to Arjun.",
      summary: "Go-live moves.",
      decisions: [],
    });
    await ingestMeeting(CLAIMS, store, { workspaceId: CLAIMS.workspaceId, meeting });
    const variants = await compareVariants(CLAIMS, repo, store, "go-live webhook", DEMO_PROJECT.id);
    expect(variants.length).toBe(3);
    const embedder = new FakeEmbeddingClient({ providerKey: "fake-1", dimension: 32, model: "fake" });
    const queryVector = (await embedder.embed(["go-live webhook"]))[0]!;
    const docs = await store.documents(CLAIMS);
    const hits = await hybridSearch({ docs, structuredIds: [DEMO_PROJECT.id], query: "go-live webhook", vectorFor: () => queryVector, queryVector });
    // Fake vectors are plumbing only; hybrid must still be workspace-scoped.
    expect(hits.every((h) => h.document.workspaceId === CLAIMS.workspaceId)).toBe(true);
  }, 30_000);
});
