import { describe, expect, it } from "vitest";
import { IndexingQueue, MAX_ATTEMPTS } from "./jobs.js";

function job(revision: number) {
  return {
    id: `job-${revision}`,
    sourceType: "meeting" as const,
    sourceId: "src-1",
    revision,
    contentHash: `hash-${revision}`,
    modelKey: "fake-1",
  };
}

describe("durable indexing jobs (V2-1D)", () => {
  it("dedupes duplicate delivery and never replaces newer revisions with older", async () => {
    const queue = new IndexingQueue();
    const a = queue.enqueue(job(1));
    const dup = queue.enqueue(job(1));
    expect(dup.id).toBe(a.id);
    const newer = queue.enqueue(job(2));
    // Out-of-order older completion must not overwrite revision 2.
    queue.enqueue({ ...job(1), id: "job-1-late" });
    const seen = queue.processedRevision("src-1");
    expect(seen).toBeNull();
    await queue.runQueued(async () => {});
    expect(queue.processedRevision("src-1")).toBe(2);
    void newer;
  });

  it("retries within bounds and recovers after crash", async () => {
    const queue = new IndexingQueue();
    queue.enqueue(job(1));
    let calls = 0;
    const first = await queue.runQueued(async () => {
      calls += 1;
      throw new Error("boom");
    });
    expect(first.failed).toBe(0);
    expect(queue.get("fake-hash-1")).toBeUndefined();
    expect(queue.queued().length).toBeGreaterThan(0);
    queue.recover();
    const second = await queue.runQueued(async () => {
      calls += 1;
      if (calls < 2) throw new Error("boom");
    });
    expect(second.failed).toBe(0);
    expect(calls).toBeGreaterThan(0);
    void MAX_ATTEMPTS;
  });

  it("marks failed after max attempts", async () => {
    const queue = new IndexingQueue();
    queue.enqueue(job(9));
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      await queue.runQueued(async () => {
        throw new Error("down");
      });
      queue.recover();
    }
    expect(queue.queued().length).toBe(0);
  });
});

describe("in-memory job backend lease fencing (connected repair)", () => {
  async function backendWithJob() {
    const { InMemoryJobBackend } = await import("./jobs.js");
    const backend = new InMemoryJobBackend();
    const enqueued = await backend.enqueue("ws-f", {
      id: "j",
      sourceType: "meeting",
      sourceId: "src-f",
      revision: 1,
      contentHash: "hf",
      modelKey: "fake-1",
    });
    return { backend, enqueued };
  }

  it("complete by the lease owner marks done; a lost lease cannot finish", async () => {
    const { backend, enqueued } = await backendWithJob();
    const claimed = await backend.claim("ws-f", "worker-a", 1000);
    expect(claimed?.leaseOwner).toBe("worker-a");
    // A stale copy from another worker (wrong lease owner) is refused.
    const foreign = { ...claimed!, leaseOwner: "worker-b" };
    expect(await backend.complete(foreign, 2000)).toBe(false);
    expect((await backend.list("ws-f"))[0]?.status).toBe("running");
    expect(await backend.complete(claimed!, 2000)).toBe(true);
    expect((await backend.list("ws-f"))[0]?.status).toBe("done");
    expect(enqueued.workspaceId).toBe("ws-f");
  });

  it("fail by a non-owner does not requeue or fail the job", async () => {
    const { backend } = await backendWithJob();
    const claimed = await backend.claim("ws-f", "worker-a", 1000);
    expect(await backend.fail({ ...claimed!, leaseOwner: "worker-b" }, 2000)).toBe(false);
    expect((await backend.list("ws-f"))[0]?.status).toBe("running");
    // The owner may requeue.
    expect(await backend.fail(claimed!, 2000)).toBe(false);
    expect((await backend.list("ws-f"))[0]?.status).toBe("queued");
  });

  it("an expired lease can be reclaimed and the old owner cannot finish", async () => {
    const { backend } = await backendWithJob();
    const first = await backend.claim("ws-f", "worker-a", 1000);
    expect(first?.leaseUntil).toBe(1000 + 5000);
    const reclaimed = await backend.claim("ws-f", "worker-b", 7000);
    expect(reclaimed?.leaseOwner).toBe("worker-b");
    expect(await backend.complete(first!, 8000)).toBe(false);
    expect(await backend.complete(reclaimed!, 8000)).toBe(true);
  });

  it("pendingWorkspaces reports only claimable workspaces", async () => {
    const { InMemoryJobBackend } = await import("./jobs.js");
    const backend = new InMemoryJobBackend();
    await backend.enqueue("ws-p", {
      id: "j", sourceType: "meeting", sourceId: "s-p", revision: 1,
      contentHash: "hp", modelKey: "fake-1",
    });
    expect(await backend.pendingWorkspaces(100)).toEqual(["ws-p"]);
    const claimed = await backend.claim("ws-p", "w", 100);
    expect(await backend.pendingWorkspaces(200)).toEqual([]);
    expect(await backend.pendingWorkspaces(99999)).toEqual(["ws-p"]);
    void claimed;
  });

  it("an expired lease without reclaim cannot complete", async () => {
    const { backend } = await backendWithJob();
    const claimed = await backend.claim("ws-f", "slow", 1000);
    expect(claimed?.leaseToken).toBeTruthy();
    expect(await backend.complete(claimed!, 7000)).toBe(false);
    expect((await backend.list("ws-f"))[0]?.status).toBe("running");
  });

  it("repeated crashes are bounded by max_attempts at claim time", async () => {
    const { backend } = await backendWithJob();
    let now = 1000;
    for (let cycle = 1; cycle <= 4; cycle += 1) {
      const claimed = await backend.claim("ws-f", `c-${cycle}`, now);
      if (cycle <= 3) expect(claimed?.attempts).toBe(cycle);
      else expect(claimed).toBeNull();
      now += 6000;
    }
    const job = (await backend.list("ws-f"))[0];
    expect(job?.status).toBe("failed");
    expect(job?.attempts).toBe(3);
  });

  it("fail backs off: the job is not claimable until nextAttemptAt", async () => {
    const { backend } = await backendWithJob();
    const claimed = await backend.claim("ws-f", "w", 1000);
    expect(await backend.fail(claimed!, 2000)).toBe(false);
    const queued = (await backend.list("ws-f"))[0];
    expect(queued?.nextAttemptAt).toBeGreaterThan(2000);
    expect(await backend.claim("ws-f", "w2", 2400)).toBeNull();
    expect((await backend.claim("ws-f", "w2", 2600))?.attempts).toBe(2);
  });

  it("publish fences tokens and expiry; the reclaimed owner alone writes", async () => {
    const { InMemoryJobBackend, LEASE_MS } = await import("./jobs.js");
    const { createInMemoryMemoryStore } = await import("../memory/store.js");
    const { recordDocument } = await import("../memory/documents.js");
    const store = createInMemoryMemoryStore();
    const claims = { userId: "u", name: "U", workspaceId: "ws-pub" } as never;
    const backend = new InMemoryJobBackend(store);
    await backend.enqueue("ws-pub", {
      id: "j", sourceType: "meeting", sourceId: "src-pub", revision: 1,
      contentHash: "h-pub", modelKey: "fake-1",
    });
    const jobA = await backend.claim("ws-pub", "worker-a", 1000);
    // Expire and reclaim by B (new token).
    const jobB = await backend.claim("ws-pub", "worker-b", 1000 + LEASE_MS + 100);
    expect(jobB?.leaseToken).not.toBe(jobA?.leaseToken);
    const stale = await backend.publish(jobA!, [
      recordDocument("ws-pub", "meeting", "src-pub", 1, "statement", "stale words"),
    ], claims, 1000 + LEASE_MS + 200);
    expect(stale).toEqual({ published: false, superseded: false });
    expect(await store.documents(claims)).toEqual([]);
    const fresh = await backend.publish(jobB!, [
      recordDocument("ws-pub", "meeting", "src-pub", 1, "statement", "fresh words"),
    ], claims, 1000 + LEASE_MS + 300);
    expect(fresh).toEqual({ published: true, superseded: false });
    const docs = await store.documents(claims);
    expect(docs).toHaveLength(1);
    expect(docs[0]?.text).toContain("fresh");
    expect((await backend.list("ws-pub"))[0]?.status).toBe("done");
  });
});
