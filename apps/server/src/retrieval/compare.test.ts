import { describe, expect, it } from "vitest";
import { DEMO_PROJECT, WORKSPACE_ID, type AuthClaims } from "@office/shared";
import { createInMemoryRepo } from "../db/repo.js";
import { createInMemoryMemoryStore } from "../memory/store.js";
import { compareVariants, ingestMeeting } from "./compare.js";

const CLAIMS: AuthClaims = { userId: "dev-maya", name: "Maya", workspaceId: WORKSPACE_ID };

describe("executable source→index→query flow", () => {
  it("ingests a meeting and compares structured, FTS and hybrid retrieval", async () => {
    const repo = createInMemoryRepo();
    const store = createInMemoryMemoryStore();
    const meeting = await repo.createMeeting(CLAIMS, {
      zoneId: "acme_room",
      transcript: "Maya: Go-live moves to Friday.\nWe reassign the webhook to Arjun.",
      summary: "Go-live moves.",
      decisions: [],
    });
    await ingestMeeting(CLAIMS, store, { workspaceId: CLAIMS.workspaceId, meeting });
    const variants = await compareVariants(CLAIMS, repo, store, "go-live webhook", DEMO_PROJECT.id);
    expect(variants.map((v) => v.variant)).toEqual(["structured", "fts", "hybrid"]);
    expect(variants.find((v) => v.variant === "fts")!.sourceIds.length).toBeGreaterThan(0);
    expect(variants.find((v) => v.variant === "hybrid")!.sourceIds.length).toBeGreaterThan(0);
    expect(variants.every((v) => v.ms >= 0)).toBe(true);
  });

  it("rejects foreign endpoints for links and keeps stale docs out", async () => {
    const store = createInMemoryMemoryStore();
    await store.upsertDocuments(CLAIMS, [
      {
        id: "m:0", workspaceId: CLAIMS.workspaceId, sourceType: "meeting", sourceId: "m",
        revision: 2, authority: "statement", text: "newest text", speaker: null,
        startOffset: 0, endOffset: 10, occurredAt: 1700000000000, contentHash: "aa",
      },
    ]);
    // Foreign link endpoint fails closed.
    await expect(
      store.addLink(CLAIMS, {
        workspaceId: CLAIMS.workspaceId, meetingId: "m", entityKind: "project",
        entityId: "foreign-project-404", confidence: "explicit", source: "record-link",
      }),
    ).rejects.toThrow();
    // Deletion tombstones: re-upsert of the same revision stays dead.
    await store.deleteDocuments(CLAIMS, "m");
    await store.upsertDocuments(CLAIMS, [
      {
        id: "m:0", workspaceId: CLAIMS.workspaceId, sourceType: "meeting", sourceId: "m",
        revision: 2, authority: "statement", text: "newest text", speaker: null,
        startOffset: 0, endOffset: 10, occurredAt: 1700000000000, contentHash: "aa",
      },
    ]);
    expect(await store.documents(CLAIMS)).toEqual([]);
  });
});
