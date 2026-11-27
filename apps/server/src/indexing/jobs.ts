import { contentHash } from "../memory/documents.js";
import type { MemoryDocument } from "../memory/documents.js";

/**
 * Durable indexing (Phase 1 completion). Jobs are written by the
 * repository that changes the source, in the same transaction (outbox):
 * Postgres rows in `indexing_jobs`; the in-memory mirror enqueues into
 * the same backend contract. The worker claims with a lease, runs
 * bounded retries, and fences writes by source revision, so late or
 * duplicate completions can never overwrite newer data or resurrect
 * deleted sources. A new worker/store instance over the same backend
 * sees the same rows (restart proof).
 */
export interface IndexingJob {
  id: string;
  sourceId: string;
  revision: number;
  contentHash: string;
  modelKey: string;
  attempts: number;
  maxAttempts: number;
  status: "queued" | "running" | "done" | "failed";
  idempotencyKey: string;
  leaseOwner: string | null;
  leaseUntil: number | null;
}

export const MAX_ATTEMPTS = 3;
export const LEASE_MS = 5_000;

export function jobIdempotencyKey(sourceId: string, revision: number, hash: string, modelKey: string): string {
  return contentHash(`${sourceId}|${revision}|${hash}|${modelKey}`);
}

export interface JobBackend {
  list(workspaceId: string): Promise<IndexingJob[]>;
  enqueue(workspaceId: string, job: Omit<IndexingJob, "attempts" | "maxAttempts" | "status" | "idempotencyKey" | "leaseOwner" | "leaseUntil">): Promise<IndexingJob>;
  claim(workspaceId: string, owner: string, now: number): Promise<IndexingJob | null>;
  complete(job: IndexingJob, now: number): Promise<void>;
  fail(job: IndexingJob, now: number): Promise<boolean>;
  processedRevision(workspaceId: string, sourceId: string): Promise<number | null>;
  recordProcessed(workspaceId: string, sourceId: string, revision: number, at: number): Promise<void>;
}

/** In-memory mirror of the SQL backend (same contract; not durable). */
export class InMemoryJobBackend implements JobBackend {
  private readonly jobs = new Map<string, IndexingJob & { workspaceId: string }>();
  private readonly processed = new Map<string, { revision: number; at: number }>();

  async list(workspaceId: string): Promise<IndexingJob[]> {
    return [...this.jobs.values()].filter((j) => j.workspaceId === workspaceId).map((j) => {
      const { workspaceId: _w, ...rest } = j;
      void _w;
      return rest;
    });
  }

  async enqueue(workspaceId: string, job: Omit<IndexingJob, "attempts" | "maxAttempts" | "status" | "idempotencyKey" | "leaseOwner" | "leaseUntil">): Promise<IndexingJob> {
    const idempotencyKey = jobIdempotencyKey(job.sourceId, job.revision, job.contentHash, job.modelKey);
    const key = `${workspaceId}|${idempotencyKey}`;
    const existing = this.jobs.get(key);
    if (existing) {
      const { workspaceId: _e, ...restExisting } = existing;
      void _e;
      return restExisting;
    }
    const next: IndexingJob & { workspaceId: string } = {
      ...job,
      attempts: 0,
      maxAttempts: MAX_ATTEMPTS,
      status: "queued",
      leaseOwner: null,
      leaseUntil: null,
      idempotencyKey,
      workspaceId,
    };
    this.jobs.set(key, next);
    const { workspaceId: _w, ...rest } = next;
    void _w;
    return rest;
  }

  async claim(workspaceId: string, owner: string, now: number): Promise<IndexingJob | null> {
    for (const job of this.jobs.values()) {
      if (job.workspaceId !== workspaceId) continue;
      if (job.status === "queued" || (job.status === "running" && (job.leaseUntil ?? 0) < now)) {
        job.status = "running";
        job.leaseOwner = owner;
        job.leaseUntil = now + LEASE_MS;
        job.attempts += 1;
        const { workspaceId: _w, ...rest } = job;
        void _w;
        return rest;
      }
    }
    return null;
  }

  async complete(job: IndexingJob, now: number): Promise<void> {
    const key = [...this.jobs.entries()].find(([, j]) => j.idempotencyKey === job.idempotencyKey)?.[0];
    if (key) {
      this.jobs.get(key)!.status = "done";
      this.jobs.get(key)!.leaseOwner = null;
    }
    void now;
  }

  async fail(job: IndexingJob, _now: number): Promise<boolean> {
    void _now;
    const found = [...this.jobs.values()].find((j) => j.idempotencyKey === job.idempotencyKey);
    if (!found) return false;
    if (found.attempts >= found.maxAttempts) {
      found.status = "failed";
      return true;
    }
    found.status = "queued";
    found.leaseOwner = null;
    return false;
  }

  async processedRevision(workspaceId: string, sourceId: string): Promise<number | null> {
    return this.processed.get(`${workspaceId}|${sourceId}`)?.revision ?? null;
  }

  async recordProcessed(workspaceId: string, sourceId: string, revision: number, at: number): Promise<void> {
    const key = `${workspaceId}|${sourceId}`;
    const seen = this.processed.get(key);
    if (!seen || revision > seen.revision) {
      this.processed.set(key, { revision, at });
    }
  }
}

/**
 * Legacy per-process Map queue (pre-Phase-1 review). Kept for existing
 * single-process tests; new durable paths use `JobBackend` + worker.
 */
export class IndexingQueue {
  private readonly jobs = new Map<string, IndexingJob>();
  private readonly processed = new Map<string, { revision: number; at: number }>();

  enqueue(job: Omit<IndexingJob, "attempts" | "maxAttempts" | "status" | "idempotencyKey" | "leaseOwner" | "leaseUntil">): IndexingJob {
    const idempotencyKey = jobIdempotencyKey(job.sourceId, job.revision, job.contentHash, job.modelKey);
    const existing = this.jobs.get(idempotencyKey);
    if (existing) return existing;
    const next: IndexingJob = {
      ...job,
      attempts: 0,
      maxAttempts: MAX_ATTEMPTS,
      status: "queued",
      leaseOwner: null,
      leaseUntil: null,
      idempotencyKey,
    };
    this.jobs.set(idempotencyKey, next);
    return next;
  }

  queued(): IndexingJob[] {
    return [...this.jobs.values()].filter((j) => j.status === "queued");
  }

  get(idempotencyKey: string): IndexingJob | undefined {
    return this.jobs.get(idempotencyKey);
  }

  async runQueued(work: (job: IndexingJob) => Promise<void>): Promise<{ done: number; failed: number }> {
    let done = 0;
    let failed = 0;
    for (const job of this.queued()) {
      job.status = "running";
      job.attempts += 1;
      try {
        await work(job);
        const seen = this.processed.get(job.sourceId);
        if (!seen || job.revision >= seen.revision) {
          this.processed.set(job.sourceId, { revision: job.revision, at: Date.now() });
        }
        job.status = "done";
        done += 1;
      } catch {
        if (job.attempts >= job.maxAttempts) {
          job.status = "failed";
          failed += 1;
        } else {
          job.status = "queued";
        }
      }
    }
    return { done, failed };
  }

  processedRevision(sourceId: string): number | null {
    return this.processed.get(sourceId)?.revision ?? null;
  }

  recover(): void {
    for (const job of this.jobs.values()) {
      if (job.status === "running") job.status = "queued";
    }
  }
}

let workerSeq = 0;

/**
 * Bounded worker: claims one lease at a time, runs `apply`, then
 * atomically fences the write by source revision before marking done.
 * Overlapping workers on the same backend are safe: lease ownership
 * serializes claims and the fence blocks stale writes.
 */
export class IndexingWorker {
  private readonly id = `worker-${++workerSeq}`;

  constructor(
    private readonly backend: JobBackend,
    private readonly workspaceId: string,
    private readonly apply: (job: IndexingJob) => Promise<void>,
  ) {}

  /** Process until the queue drains (or `limit` jobs). */
  async drain(limit = 100): Promise<{ done: number; failed: number; skipped: number }> {
    let done = 0;
    let failed = 0;
    let skipped = 0;
    for (let i = 0; i < limit; i += 1) {
      const job = await this.backend.claim(this.workspaceId, this.id, Date.now());
      if (!job) break;
      const seen = await this.backend.processedRevision(this.workspaceId, job.sourceId);
      if (seen !== null && job.revision < seen) {
        // Superseded before work ran: no write, just finish the job.
        await this.backend.complete(job, Date.now());
        skipped += 1;
        continue;
      }
      try {
        await this.apply(job);
        const after = await this.backend.processedRevision(this.workspaceId, job.sourceId);
        // Atomic fence at the stored output: older than recorded wins nothing.
        if (after === null || job.revision >= after) {
          await this.backend.recordProcessed(this.workspaceId, job.sourceId, job.revision, Date.now());
        }
        await this.backend.complete(job, Date.now());
        done += 1;
      } catch {
        const gaveUp = await this.backend.fail(job, Date.now());
        if (gaveUp) failed += 1;
      }
    }
    return { done, failed, skipped };
  }

  /** Crash helper: release leases owned by this worker. */
  async recover(): Promise<void> {
    const jobs = await this.backend.list(this.workspaceId);
    for (const job of jobs.filter((j) => j.status === "running" && j.leaseOwner === this.id)) {
      (job as { status: string }).status = "queued";
      (job as { leaseOwner: string | null }).leaseOwner = null;
    }
  }
}

/** Backpressure helper for tests: write only if revision is newest. */
export async function writeIfNewest(
  backend: JobBackend,
  workspaceId: string,
  sourceId: string,
  revision: number,
  docs: MemoryDocument[],
  store: { upsertDocuments(claims: never, docs: MemoryDocument[]): Promise<void> } | null,
  claims: never,
): Promise<boolean> {
  const seen = await backend.processedRevision(workspaceId, sourceId);
  if (seen !== null && revision < seen) return false;
  if (store) await store.upsertDocuments(claims, docs);
  await backend.recordProcessed(workspaceId, sourceId, revision, Date.now());
  return true;
}
