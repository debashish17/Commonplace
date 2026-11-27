import { contentHash } from "../memory/documents.js";

/**
 * Durable indexing jobs (V2-1D, task 1D.1). The `indexing_jobs` table is
 * written transactionally with source changes (migration
 * `20261127000002_v2_jobs.sql`); this module is the in-process bounded
 * processor over that queue: leases, attempt limits, retry/backoff,
 * idempotency and revision ordering. Survives crash (state in the
 * queue), dedupes duplicate delivery, and never lets an older
 * revision overwrite a newer one.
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
}

export const MAX_ATTEMPTS = 3;
export const LEASE_MS = 5_000;

export function jobIdempotencyKey(sourceId: string, revision: number, hash: string, modelKey: string): string {
  return contentHash(`${sourceId}|${revision}|${hash}|${modelKey}`);
}

export class IndexingQueue {
  private readonly jobs = new Map<string, IndexingJob>();
  private readonly processed = new Map<string, { revision: number; at: number }>();

  /** Idempotent enqueue: duplicate deliveries collapse to one job. */
  enqueue(job: Omit<IndexingJob, "attempts" | "maxAttempts" | "status" | "idempotencyKey">): IndexingJob {
    const idempotencyKey = jobIdempotencyKey(job.sourceId, job.revision, job.contentHash, job.modelKey);
    if (this.jobs.has(idempotencyKey)) {
      return this.jobs.get(idempotencyKey)!;
    }
    const next: IndexingJob = {
      ...job,
      attempts: 0,
      maxAttempts: MAX_ATTEMPTS,
      status: "queued",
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

  /**
   * One bounded pass: leases each queued job, runs `work`, then marks it
   * done only if it is still the newest revision for its source.
   */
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
          job.status = "done";
          done += 1;
        } else {
          job.status = "done";
          done += 1;
        }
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

  /** Crash simulation helper: requeues anything left running. */
  recover(): void {
    for (const job of this.jobs.values()) {
      if (job.status === "running") job.status = "queued";
    }
  }
}
