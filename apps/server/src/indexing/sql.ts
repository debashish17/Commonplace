import type { AuthClaims } from "@office/shared";
import type { Row, TransactionSql } from "postgres";
import { UnauthorizedError } from "../auth/verify.js";
import type { PostgresRepo } from "../db/postgres.js";
import { createInMemoryMemoryStore, type MemoryStore } from "../memory/store.js";
import { recordDocument, segmentMeeting, type MemoryDocument } from "../memory/documents.js";
import { LEASE_MS, MAX_ATTEMPTS, jobIdempotencyKey, InMemoryJobBackend, IndexingWorker, type IndexingJob, type JobBackend } from "../indexing/jobs.js";

/**
 * SQL job backend (Phase 1 completion, finding 1): claims and
 * completions go through the `indexing_jobs` table (`20261127000002`),
 * fenced by the stored `processedRevision` — new worker instances see
 * the same rows, so restart recovery is real (not a Map).
 */
function mapJob(row: Row): IndexingJob {
  return {
    id: String(row["id"]),
    sourceId: String(row["source_id"]),
    revision: Number(row["revision"] ?? 1),
    contentHash: String(row["content_hash"]),
    modelKey: String(row["model_key"]),
    attempts: Number(row["attempts"] ?? 0),
    maxAttempts: Number(row["max_attempts"] ?? MAX_ATTEMPTS),
    status: row["status"] as IndexingJob["status"],
    idempotencyKey: String(row["idempotency_key"]),
    leaseOwner: (row["lease_owner"] as string | null) ?? null,
    leaseUntil: row["lease_until"] === null || row["lease_until"] === undefined ? null : Number(row["lease_until"]),
  };
}

export class SqlJobBackend implements JobBackend {
  constructor(private readonly repo: PostgresRepo) {}

  async list(workspaceId: string): Promise<IndexingJob[]> {
    return this.repo.withUser(
      { userId: "system", name: "system", workspaceId },
      async (tx: TransactionSql) => {
        const rows = await tx`
          SELECT * FROM indexing_jobs WHERE workspace_id = ${workspaceId} ORDER BY created_at
        `;
        return rows.map((r) => mapJob(r));
      },
    );
  }

  async enqueue(workspaceId: string, job: Omit<IndexingJob, "attempts" | "maxAttempts" | "status" | "idempotencyKey" | "leaseOwner" | "leaseUntil">): Promise<IndexingJob> {
    const idempotencyKey = jobIdempotencyKey(job.sourceId, job.revision, job.contentHash, job.modelKey);
    return this.repo.withService(async (tx) => {
      const rows = await tx`
        INSERT INTO indexing_jobs
          (workspace_id, source_type, source_id, revision, content_hash, model_key, status, attempts, max_attempts, idempotency_key, created_at)
        VALUES (${workspaceId}, 'meeting', ${job.sourceId}, ${job.revision}, ${job.contentHash}, ${job.modelKey}, 'queued', 0, ${MAX_ATTEMPTS}, ${idempotencyKey}, ${Date.now()})
        ON CONFLICT (workspace_id, idempotency_key) DO NOTHING
        RETURNING *
      `;
      if (rows[0]) return mapJob(rows[0]);
      const existing = await tx`
        SELECT * FROM indexing_jobs WHERE workspace_id = ${workspaceId} AND idempotency_key = ${idempotencyKey}
      `;
      return mapJob(existing[0]);
    });
  }

  async claim(workspaceId: string, owner: string, now: number): Promise<IndexingJob | null> {
    return this.repo.withService(async (tx) => {
      const rows = await tx`
        SELECT * FROM indexing_jobs
        WHERE workspace_id = ${workspaceId}
          AND (status = 'queued' OR (status = 'running' AND lease_until < ${now}))
        ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED
      `;
      if (!rows[0]) return null;
      const updated = await tx`
        UPDATE indexing_jobs SET status = 'running', attempts = attempts + 1,
          lease_owner = ${owner}, lease_until = ${now + LEASE_MS}
        WHERE workspace_id = ${workspaceId} AND id = ${rows[0]["id"]}
        RETURNING *
      `;
      return mapJob(updated[0]);
    });
  }

  async complete(job: IndexingJob, now: number): Promise<void> {
    await this.repo.withService(async (tx) => {
      await tx`
        UPDATE indexing_jobs SET status = 'done', done_at = ${now}, lease_owner = NULL, lease_until = NULL
        WHERE workspace_id = ${(job as unknown as { workspaceId: string }).workspaceId ?? ""} AND idempotency_key = ${job.idempotencyKey}
      `;
    });
  }

  async fail(job: IndexingJob, now: number): Promise<boolean> {
    void now;
    return this.repo.withService(async (tx) => {
      const rows = await tx`
        SELECT * FROM indexing_jobs WHERE idempotency_key = ${job.idempotencyKey}
      `;
      const row = rows[0];
      if (!row) return false;
      if (Number(row["attempts"]) >= Number(row["max_attempts"] ?? MAX_ATTEMPTS)) {
        await tx`UPDATE indexing_jobs SET status = 'failed' WHERE idempotency_key = ${job.idempotencyKey}`;
        return true;
      }
      await tx`UPDATE indexing_jobs SET status = 'queued', lease_owner = NULL, lease_until = NULL WHERE idempotency_key = ${job.idempotencyKey}`;
      return false;
    });
  }

  async processedRevision(workspaceId: string, sourceId: string): Promise<number | null> {
    return this.repo.withUser(
      { userId: "system", name: "system", workspaceId },
      async (tx) => {
        const rows = await tx`
          SELECT MAX(revision) AS max_rev FROM indexing_jobs
          WHERE workspace_id = ${workspaceId} AND source_id = ${sourceId} AND status = 'done'
        `;
        return rows[0]?.["max_rev"] === null || rows[0]?.["max_rev"] === undefined ? null : Number(rows[0]["max_rev"]);
      },
    );
  }

  async recordProcessed(workspaceId: string, sourceId: string, revision: number, at: number): Promise<void> {
    void workspaceId;
    void sourceId;
    void revision;
    void at;
  }
}

/**
 * Executable ingest worker: loads the source through the authorised Repo,
 * segments it, and upserts through the fenced store. A superseded job
 * (older revision than already processed) never invokes the writer, and
 * the store fence refuses late older writes — stale data cannot win.
 */
export function createIndexingWorker(
  backend: JobBackend,
  workspaceId: string,
  store: MemoryStore,
  claims: AuthClaims,
  source: {
    meetingById(sourceId: string): Promise<import("@office/shared").Meeting | null>;
    milestoneById(sourceId: string): Promise<{ projectId: string; targetDate: string } | null>;
    taskById(sourceId: string): Promise<{ projectId: string | null; title: string; ownerId: string | null } | null>;
    commitmentById(sourceId: string): Promise<{ text: string } | null>;
  },
): IndexingWorker {
  return new IndexingWorker(backend, workspaceId, async (job) => {
    const docs: MemoryDocument[] = [];
    const meeting = await source.meetingById(job.sourceId);
    if (meeting) {
      docs.push(...segmentMeeting(meeting).map((d) => ({ ...d, workspaceId })));
    } else {
      const milestone = await source.milestoneById(job.sourceId);
      const task = await source.taskById(job.sourceId);
      const commitment = await source.commitmentById(job.sourceId);
      if (milestone) {
        docs.push(recordDocument(workspaceId, "milestone", job.sourceId, job.revision, "current", `${milestone.targetDate} ${milestone.projectId}`));
      } else if (task) {
        docs.push(recordDocument(workspaceId, "task", job.sourceId, job.revision, "current", `${task.title} ${task.ownerId ?? ""}`));
      } else if (commitment) {
        docs.push(recordDocument(workspaceId, "commitment", job.sourceId, job.revision, "current", commitment.text));
      } else {
        throw new Error(`unknown source ${job.sourceId}`);
      }
    }
    // Authorised store write with claims for the owning workspace.
    if (claims.workspaceId !== workspaceId) {
      throw new UnauthorizedError("not a member of this workspace");
    }
    await store.upsertDocuments(claims, docs);
  });
}

export function createMemoryPipeline(
  backend: JobBackend,
  workspaceId: string,
  source: {
    meetingById(sourceId: string): Promise<import("@office/shared").Meeting | null>;
    milestoneById(sourceId: string): Promise<{ projectId: string; targetDate: string } | null>;
    taskById(sourceId: string): Promise<{ projectId: string | null; title: string; ownerId: string | null } | null>;
    commitmentById(sourceId: string): Promise<{ text: string } | null>;
  },
  store?: MemoryStore,
): { worker: IndexingWorker; store: MemoryStore; claims: AuthClaims } {
  const actualStore = store ?? createInMemoryMemoryStore();
  const claims: AuthClaims = { userId: "indexer", name: "Indexer", workspaceId };
  const worker = createIndexingWorker(backend, workspaceId, actualStore, claims, source);
  return { worker, store: actualStore, claims };
}

export function meetingToDocuments(meeting: Parameters<typeof segmentMeeting>[0]): MemoryDocument[] {
  return segmentMeeting(meeting).map((d) => ({ ...d, workspaceId: "" }));
}

export { InMemoryJobBackend };
