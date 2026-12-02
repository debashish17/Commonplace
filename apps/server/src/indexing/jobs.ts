import { randomUUID } from "node:crypto";
import { contentHash } from "../memory/documents.js";
import type { MemoryDocument } from "../memory/documents.js";
import type { AuthClaims } from "@office/shared";
import type { MemoryStore } from "../memory/store.js";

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
  /** Unique token minted by every claim. Fences publication across
   *  processes (worker ids alone can collide after a restart). */
  leaseToken: string | null;
  /** Earliest time the job may be claimed again (retry backoff). */
  nextAttemptAt: number | null;
}

export type JobSourceType = "meeting" | "milestone" | "task" | "commitment";

/** Everything a caller supplies when enqueueing (backend fills the rest). */
export type EnqueueInput = Omit<
  IndexingJob,
  | "workspaceId" | "attempts" | "maxAttempts" | "status" | "idempotencyKey"
  | "leaseOwner" | "leaseUntil" | "leaseToken" | "nextAttemptAt"
>;

export const MAX_ATTEMPTS = 3;
export const LEASE_MS = 5_000;
export const BACKOFF_BASE_MS = 500;
export const BACKOFF_CAP_MS = 30_000;

/** Bounded retry backoff: linear in attempts, capped (ms). */
export function backoffMs(attempts: number): number {
  return Math.min(BACKOFF_BASE_MS * Math.max(1, attempts), BACKOFF_CAP_MS);
}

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
  /**
   * Atomic evidence publication: validate the claimant's lease token and
   * expiry, the source revision fence and deletion state, replace the
   * evidence, record progress and finish the job — in one transaction.
   * A lease-lost or expired worker publishes nothing.
   */
  publish(job: IndexingJob, docs: MemoryDocument[], claims: AuthClaims, now: number): Promise<PublishResult>;
}

export interface PublishResult {
  /** Evidence was written and the job finished done. */
  published: boolean;
  /** The source was already at a newer revision: job finished without a write. */
  superseded: boolean;
}

/** In-memory mirror of the SQL backend (same contract; not durable). */
export class InMemoryJobBackend implements JobBackend {
  private readonly jobs = new Map<string, IndexingJob>();
  private readonly processed = new Map<string, { revision: number; at: number }>();
  private readonly deletedSources = new Set<string>();

  constructor(private readonly store?: MemoryStore) {}

  private key(workspaceId: string, idempotencyKey: string): string {
    return `${workspaceId}|${idempotencyKey}`;
  }

  /** A job is claimable when typed queued, attempts remain, backoff allows. */
  private claimable(job: IndexingJob, now: number): boolean {
    if (job.attempts >= job.maxAttempts) return false;
    if (job.nextAttemptAt !== null && job.nextAttemptAt > now) return false;
    return job.status === "queued" || (job.status === "running" && (job.leaseUntil ?? 0) < now);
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
      leaseToken: null,
      nextAttemptAt: null,
      idempotencyKey,
    };
    this.jobs.set(key, next);
    return structuredClone(next);
  }

  async claim(workspaceId: string, owner: string, now: number): Promise<IndexingJob | null> {
    // Crash sweep: expired running jobs that exhausted attempts fail.
    for (const job of this.jobs.values()) {
      if (
        job.workspaceId === workspaceId && job.status === "running" &&
        (job.leaseUntil ?? 0) < now && job.attempts >= job.maxAttempts
      ) {
        job.status = "failed";
        job.leaseOwner = null;
        job.leaseUntil = null;
        job.leaseToken = null;
      }
    }
    for (const job of this.jobs.values()) {
      if (job.workspaceId !== workspaceId || !this.claimable(job, now)) continue;
      job.status = "running";
      job.leaseOwner = owner;
      job.leaseUntil = now + LEASE_MS;
      job.leaseToken = randomUUID();
      job.nextAttemptAt = null;
      job.attempts += 1;
      return structuredClone(job);
    }
    return null;
  }

  /** Lease fence: current owner, matching token, unexpired lease. */
  private owns(job: IndexingJob, now: number): IndexingJob | null {
    const found = this.jobs.get(this.key(job.workspaceId, job.idempotencyKey));
    if (!found) return null;
    if (found.status !== "running" || found.leaseOwner !== job.leaseOwner) return null;
    if (found.leaseToken !== job.leaseToken) return null;
    if ((found.leaseUntil ?? 0) <= now) return null;
    return found;
  }

  async complete(job: IndexingJob, now: number): Promise<boolean> {
    const found = this.owns(job, now);
    if (!found) return false;
    found.status = "done";
    found.leaseOwner = null;
    found.leaseUntil = null;
    found.leaseToken = null;
    return true;
  }

  async fail(job: IndexingJob, now: number): Promise<boolean> {
    const found = this.owns(job, now);
    if (!found) return false;
    found.leaseOwner = null;
    found.leaseUntil = null;
    found.leaseToken = null;
    if (found.attempts >= found.maxAttempts) {
      found.status = "failed";
      found.nextAttemptAt = null;
      return true;
    }
    found.status = "queued";
    found.nextAttemptAt = now + backoffMs(found.attempts);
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
      if (this.claimable(job, now)) seen.add(job.workspaceId);
    }
    return [...seen];
  }

  async publish(job: IndexingJob, docs: MemoryDocument[], claims: AuthClaims, now: number): Promise<PublishResult> {
    // Fence first: only the current token holder with an unexpired lease
    // may publish; a reclaimed or expired worker writes nothing.
    const found = this.owns(job, now);
    if (!found) return { published: false, superseded: false };
    const seen = await this.processedRevision(job.workspaceId, job.sourceId);
    if (seen !== null && job.revision < seen) {
      await this.complete(job, now);
      return { published: false, superseded: true };
    }
    if (this.deletedSources.has(`${job.workspaceId}|${job.sourceId}`)) {
      // Deleted source: never publish. Finish so the job does not churn.
      await this.complete(job, now);
      return { published: false, superseded: true };
    }
    if (!this.store) {
      throw new Error("InMemoryJobBackend requires an evidence store to publish");
    }
    await this.store.upsertDocuments(claims, docs);
    await this.recordProcessed(job.workspaceId, job.sourceId, job.revision, now);
    const finished = await this.complete(job, now);
    return finished ? { published: true, superseded: false } : { published: false, superseded: false };
  }

  /** Tombstone helper: mark a source deleted without any chunks. */
  markDeleted(workspaceId: string, sourceId: string): void {
    this.deletedSources.add(`${workspaceId}|${sourceId}`);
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
      leaseToken: null,
      nextAttemptAt: null,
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
 * Bounded worker: claims one lease at a time, builds the evidence docs
 * for the job, then publishes them through the backend's atomic
 * lease-token-fenced publish (validate token+expiry, revision and
 * deletion fences, write evidence, record progress, finish job — one
 * transaction on the SQL backend). Overlapping or reclaimed workers
 * publish nothing; there is no write-then-check window.
 */
export class IndexingWorker {
  private readonly id = `worker-${++workerSeq}`;

  constructor(
    private readonly backend: JobBackend,
    private readonly workspaceId: string,
    private readonly claims: AuthClaims,
    private readonly build: (job: IndexingJob) => Promise<MemoryDocument[]>,
  ) {}

  /** Process until no job is claimable (or `limit` jobs). */
  async drain(limit = 100): Promise<{ done: number; failed: number; skipped: number }> {
    let done = 0;
    let failed = 0;
    let skipped = 0;
    for (let i = 0; i < limit; i += 1) {
      const now = Date.now();
      const job = await this.backend.claim(this.workspaceId, this.id, now);
      if (!job) break;
      try {
        const docs = await this.build(job);
        const result = await this.backend.publish(job, docs, this.claims, Date.now());
        if (result.published) done += 1;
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
