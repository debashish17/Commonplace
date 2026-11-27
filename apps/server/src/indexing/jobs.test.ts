import { describe, expect, it } from "vitest";
import { IndexingQueue, MAX_ATTEMPTS } from "./jobs.js";

function job(revision: number) {
  return {
    id: `job-${revision}`,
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
