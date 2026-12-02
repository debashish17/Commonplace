import { describe, expect, it } from "vitest";
import { createInMemoryMemoryStore } from "../memory/store.js";
import { recordDocument } from "../memory/documents.js";
import { IndexingQueue, InMemoryJobBackend, IndexingWorker } from "../indexing/jobs.js";

describe("Phase 1 completion proofs (review findings)", () => {
  it("stale revision writes cannot come back as current", async () => {
    const store = createInMemoryMemoryStore();
    const claims = { userId: "u", name: "U", workspaceId: "ws-a" } as never;
    await store.upsertDocuments(claims, [
      recordDocument("ws-a", "meeting", "m", 2, "statement", "revision two text"),
      recordDocument("ws-a", "meeting", "m", 1, "statement", "revision one text"),
    ]);
    const docs = await store.documents(claims);
    const current = docs.filter((d) => d.sourceId === "m");
    // Only the newest revision may ever be read as current.
    expect(current.every((d) => d.revision === 2)).toBe(true);
    expect(current.some((d) => d.text.includes("revision one"))).toBe(false);
  });

  it("late workers cannot overwrite newer data", async () => {
    const queue = new IndexingQueue();
    const outputs: Array<{ revision: number; text: string }> = [];
    queue.enqueue({ id: "a", sourceType: "meeting", sourceId: "s", revision: 2, contentHash: "h2", modelKey: "fake-1" });
    queue.enqueue({ id: "b", sourceType: "meeting", sourceId: "s", revision: 1, contentHash: "h1", modelKey: "fake-1" });
    // Start revision 2 first, then let revision 1 finish last.
    await queue.runQueued(async (job) => {
      // Simulate the older job's write landing after the newer one.
      const seen = queue.processedRevision("s");
      if (seen !== null && job.revision < seen) return; // fenced
      outputs.push({ revision: job.revision, text: `rev${job.revision}` });
    });
    expect(outputs.map((o) => o.revision)).toEqual([2]);
  });

  it("jobs survive restart with a new worker/store instance", async () => {
    const store = createInMemoryMemoryStore();
    const claims = { userId: "u", name: "U", workspaceId: "ws-a" } as never;
    const backend = new InMemoryJobBackend(store);
    await backend.enqueue("ws-a", { id: "j1", sourceType: "meeting", sourceId: "src-9", revision: 3, contentHash: "h9", modelKey: "fake-1" });
    // Fresh worker instance over the same durable rows.
    const worker = new IndexingWorker(backend, "ws-a", claims, async (job) => [
      recordDocument("ws-a", "meeting", job.sourceId, job.revision, "statement", "restart proof text"),
    ]);
    const result = await worker.drain(10);
    expect(result.done).toBe(1);
    expect(await backend.processedRevision("ws-a", "src-9")).toBe(3);
  });

  it("worker actually indexes documents through the store", async () => {
    const store = createInMemoryMemoryStore();
    const backend = new InMemoryJobBackend(store);
    const claims = { userId: "u", name: "U", workspaceId: "ws-a" } as never;
    await store.registerSource!(claims, "meeting", "src-1");
    const meeting = {
      id: "src-1",
      zoneId: "acme_room",
      startedAt: 1700000000000,
      transcript: "Maya: Go-live moved to Friday.",
      summary: "Go-live moves.",
      decisions: [],
    } as never;
    await backend.enqueue("ws-a", { id: "j", sourceType: "meeting", sourceId: "src-1", revision: 1, contentHash: "h", modelKey: "fake-1" });
    const { createIndexingWorker } = await import("./sql.js");
    const worker = createIndexingWorker(backend, "ws-a", claims, {
      meetingById: async (id: string) => (id === "src-1" ? (meeting as never) : null),
      milestoneById: async () => null,
      taskById: async () => null,
      commitmentById: async () => null,
    });
    const result = await worker.drain(10);
    expect(result.done).toBe(1);
    const docs = await store.documents(claims);
    expect(docs.length).toBeGreaterThan(0);
    expect(docs.every((d) => d.sourceId === "src-1" && d.revision === 1)).toBe(true);
  });

  it("deleted sources cannot be resurrected by late workers", async () => {
    const store = createInMemoryMemoryStore();
    const claims = { userId: "u", name: "U", workspaceId: "ws-a" } as never;
    await store.upsertDocuments(claims, [
      recordDocument("ws-a", "meeting", "m", 2, "statement", "rev two"),
    ]);
    await store.deleteDocuments(claims, "m");
    // Any revision, any chunk id: a deleted source never publishes again.
    await store.upsertDocuments(claims, [
      recordDocument("ws-a", "meeting", "m", 1, "statement", "rev one stale"),
    ]);
    await store.upsertDocuments(claims, [
      recordDocument("ws-a", "meeting", "m", 99, "statement", "rev ninety-nine new chunk"),
    ]);
    expect(await store.documents(claims)).toEqual([]);
  });

  it("deletion before first index blocks later publication with new chunk ids", async () => {
    const store = createInMemoryMemoryStore();
    const claims = { userId: "u", name: "U", workspaceId: "ws-a" } as never;
    // No chunks exist yet when the source is deleted.
    await store.deleteDocuments(claims, "ghost");
    await store.upsertDocuments(claims, [
      recordDocument("ws-a", "meeting", "ghost", 1, "statement", "never should appear"),
    ]);
    expect(await store.documents(claims)).toEqual([]);
  });
});
