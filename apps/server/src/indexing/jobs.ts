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
  /** Owning workspace. Part of every returned job so complete/fail can fence. */
  workspaceId: string;
  /** "meeting" | "milestone" | "task" | "commitment" (worker dispatch). */
  sourceType: JobSourceType;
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

export type JobSourceType = "meeting" | "milestone" | "task" | "commitment";

/** Everything a caller supplies when enqueueing (backend fills the rest). */
export type EnqueueInput = Omit<
  IndexingJob,
  "workspaceId" | "attempts" | "maxAttempts" | "status" | "idempotencyKey" | "leaseOwner" | "leaseUntil"
>;

export const MAX_ATTEMPTS = 3;
export const LEASE_MS = 5_000;

export function jobIdempotencyKey(sourceId: string, revision: number, hash: string, modelKey: string): string {
  return contentHash(`${sourceId}|${revision}|${hash}|${modelKey}`);
}

export interface JobBackend {
  list(workspaceId: string): Promise<IndexingJob[]>;
  enqueue(workspaceId: string, job: EnqueueInput): Promise<IndexingJob>;
  claim(workspaceId: string, owner: string, now: number): Promise<IndexingJob | null>;
  /** Mark done. Fenced by the job's current lease: returns false (no write)
   *  when another worker owns the job now, so lost/expired workers can
   *  never finish work that is no longer theirs. */
  complete(job: IndexingJob, now: number): Promise<boolean>;
  /** Requeue (or terminally fail at the attempt limit). Same lease fence;
   *  returns true only when this call terminally failed the job. */
  fail(job: IndexingJob, now: number): Promise<boolean>;
  processedRevision(workspaceId: string, sourceId: string): Promise<number | null>;
  recordProcessed(workspaceId: string, sourceId: string, revision: number, at: number): Promise<void>;
  /** Workspaces with claimable work, so one poller can serve every workspace. */
  pendingWorkspaces(now: number): Promise<string[]>;
}

/** In-memory mirror of the SQL backend (same contract; not durable). */
export class InMemoryJobBackend implements JobBackend {
  private readonly jobs = new Map<string, IndexingJob>();
  private readonly processed = new Map<string, { revision: number; at: number }>();

  private key(workspaceId: string, idempotencyKey: string): string {
    return `${workspaceId}|${idempotencyKey}`;
  }

  async list(workspaceId: string): Promise<IndexingJob[]> {
    return [...this.jobs.values()].filter((j) => j.workspaceId === workspaceId).map((j) => structuredClone(j));
  }

  async enqueue(workspaceId: string, job: EnqueueInput): Promise<IndexingJob> {
    const idempotencyKey = jobIdempotencyKey(job.sourceId, job.revision, job.contentHash, job.modelKey);
    const key = this.key(workspaceId, idempotencyKey);
    const existing = this.jobs.get(key);
    if (existing) return structuredClone(existing);
    const next: IndexingJob = {
      ...job,
      workspaceId,
      attempts: 0,
      maxAttempts: MAX_ATTEMPTS,
      status: "queued",
      leaseOwner: null,
      leaseUntil: null,
      idempotencyKey,
    };
    this.jobs.set(key, next);
    return structuredClone(next);
  }

  async claim(workspaceId: string, owner: string, now: number): Promise<IndexingJob | null> {
    for (const job of this.jobs.values()) {
      if (job.workspaceId !== workspaceId) continue;
      if (job.status === "queued" || (job.status === "running" && (job.leaseUntil ?? 0) < now)) {
        job.status = "running";
        job.leaseOwner = owner;
        job.leaseUntil = now + LEASE_MS;
        job.attempts += 1;
        return structuredClone(job);
      }
    }
    return null;
  }

  /** Lease fence: only the current owner of a running job may finish it. */
  private owns(job: IndexingJob): IndexingJob | null {
    const found = this.jobs.get(this.key(job.workspaceId, job.idempotencyKey));
    if (!found) return null;
    if (found.status !== "running" || found.leaseOwner !== job.leaseOwner) return null;
    return found;
  }

  async complete(job: IndexingJob, now: number): Promise<boolean> {
    const found = this.owns(job);
    if (!found) return false;
    found.status = "done";
    found.leaseOwner = null;
    found.leaseUntil = null;
    void now;
    return true;
  }

  async fail(job: IndexingJob, now: number): Promise<boolean> {
    void now;
    const found = this.owns(job);
    if (!found) return false;
    if (found.attempts >= found.maxAttempts) {
      found.status = "failed";
      return true;
    }
    found.status = "queued";
    found.leaseOwner = null;
    found.leaseUntil = null;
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

  async pendingWorkspaces(now: number): Promise<string[]> {
    const seen = new Set<string>();
    for (const job of this.jobs.values()) {
      if (job.status === "queued" || (job.status === "running" && (job.leaseUntil ?? 0) < now)) {
        seen.add(job.workspaceId);
      }
    }
    return [...seen];
  }
}

/**
 * Legacy per-process Map queue (pre-Phase-1 review). Kept for existing
 * single-process tests; new durable paths use `JobBackend` + worker.
 */
export class IndexingQueue {
  private readonly jobs = new Map<string, IndexingJob>();
  private readonly processed = new Map<string, { revision: number; at: number }>();

  enqueue(job: EnqueueInput & { workspaceId?: string }): IndexingJob {
    const idempotencyKey = jobIdempotencyKey(job.sourceId, job.revision, job.contentHash, job.modelKey);
    const existing = this.jobs.get(idempotencyKey);
    if (existing) return existing;
    const next: IndexingJob = {
      ...job,
      workspaceId: job.workspaceId ?? "",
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
        // Lease-fenced complete: if another worker owns it now, leave it.
        if (await this.backend.complete(job, Date.now())) skipped += 1;
        else failed += 1;
        continue;
      }
      try {
        await this.apply(job);
        // Atomic fence at the stored output: older than recorded wins nothing.
        if (seen === null || job.revision >= seen) {
          await this.backend.recordProcessed(this.workspaceId, job.sourceId, job.revision, Date.now());
        }
        // Lease-fenced: a worker whose lease expired (or was reclaimed)
        // must not finish the job. Its (idempotent, revision-fenced)
        // evidence write is unaffected; the new owner re-runs to done.
        if (await this.backend.complete(job, Date.now())) done += 1;
        else skipped += 1;
      } catch {
        const gaveUp = await this.backend.fail(job, Date.now());
        if (gaveUp) failed += 1;
      }
    }
    return { done, failed, skipped };
  }

  /** Crash helper: release leases owned by this worker (requeue, bounded). */
  async recover(): Promise<void> {
    const jobs = await this.backend.list(this.workspaceId);
    for (const job of jobs.filter((j) => j.status === "running" && j.leaseOwner === this.id)) {
      await this.backend.fail(job, Date.now());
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
