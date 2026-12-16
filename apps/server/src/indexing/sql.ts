import { randomUUID } from "node:crypto";
import type { AuthClaims } from "@office/shared";
import type { Row } from "postgres";
import { UnauthorizedError } from "../auth/verify.js";
import type { PostgresRepo } from "../db/postgres.js";
import { pgWriteEvidence } from "../memory/postgres.js";
import { recordDocument, segmentMeeting, type MemoryDocument } from "../memory/documents.js";
import { backoffMs, LEASE_MS, MAX_ATTEMPTS, jobIdempotencyKey, InMemoryJobBackend, IndexingWorker, type EnqueueInput, type IndexingJob, type JobBackend, type JobSourceType, type PublishResult } from "../indexing/jobs.js";

/**
 * SQL job backend (Phase 1 completion, finding 1): claims and
 * completions go through the `indexing_jobs` table (`20261127000002`),
 * fenced by the stored `processedRevision` — new worker instances see
 * the same rows, so restart recovery is real (not a Map).
 *
 * Every read/write runs through `withService` (the server role, not a
 * fabricated user through RLS) and names `workspace_id` explicitly.
 * complete/fail/publish are lease-fenced AND expiry-checked: only the
 * current holder of a matching claim token with an unexpired lease may
 * finish, requeue or publish. `publish` validates the token, the
 * revision fence and the deletion state, writes evidence, records
 * progress and finishes the job in ONE transaction — a reclaimed or
 * expired worker publishes nothing, never late.
 */
function mapJob(row: Row): IndexingJob {
  return {
    id: String(row["id"]),
    workspaceId: String(row["workspace_id"]),
    sourceType: String(row["source_type"] ?? "meeting") as JobSourceType,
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
    leaseToken: (row["lease_token"] as string | null) ?? null,
    nextAttemptAt: row["next_attempt_at"] === null || row["next_attempt_at"] === undefined ? null : Number(row["next_attempt_at"]),
  };
}

export class SqlJobBackend implements JobBackend {
  constructor(private readonly repo: PostgresRepo) {}

  async list(workspaceId: string): Promise<IndexingJob[]> {
    return this.repo.withService(async (tx) => {
      const rows = await tx`
        SELECT * FROM indexing_jobs WHERE workspace_id = ${workspaceId} ORDER BY created_at
      `;
      return rows.map((r) => mapJob(r));
    });
  }

  async enqueue(workspaceId: string, job: EnqueueInput): Promise<IndexingJob> {
    const idempotencyKey = jobIdempotencyKey(job.sourceId, job.revision, job.contentHash, job.modelKey);
    return this.repo.withService(async (tx) => {
      const rows = await tx`
        INSERT INTO indexing_jobs
          (workspace_id, source_type, source_id, revision, content_hash, model_key, status, attempts, max_attempts, idempotency_key, created_at)
        VALUES (${workspaceId}, ${job.sourceType}, ${job.sourceId}, ${job.revision}, ${job.contentHash}, ${job.modelKey}, 'queued', 0, ${MAX_ATTEMPTS}, ${idempotencyKey}, ${Date.now()})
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
      // Crash sweep (same tx): expired leases that exhausted attempts are
      // terminal, so repeated crashes can never exceed max_attempts.
      await tx`
        UPDATE indexing_jobs
          SET status = 'failed', lease_owner = NULL, lease_until = NULL,
              lease_token = NULL, next_attempt_at = NULL
        WHERE workspace_id = ${workspaceId}
          AND status = 'running' AND lease_until < ${now}
          AND attempts >= max_attempts
      `;
      const rows = await tx`
        SELECT * FROM indexing_jobs
        WHERE workspace_id = ${workspaceId}
          AND attempts < max_attempts
          AND (next_attempt_at IS NULL OR next_attempt_at <= ${now})
          AND (status = 'queued' OR (status = 'running' AND lease_until < ${now}))
        ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED
      `;
      if (!rows[0]) return null;
      // Note: attempts was already < max for the SELECT above is not
      // guaranteed after a prior claim cycle if attempts grew in another
      // tx; re-check under the row lock before handing the job out.
      const current = await tx`
        SELECT * FROM indexing_jobs WHERE id = ${rows[0]["id"]} FOR UPDATE
      `;
      if (Number(current[0]["attempts"]) >= Number(current[0]["max_attempts"] ?? MAX_ATTEMPTS)) {
        await tx`
          UPDATE indexing_jobs SET status = 'failed', lease_owner = NULL,
            lease_until = NULL, lease_token = NULL, next_attempt_at = NULL
          WHERE id = ${current[0]["id"]}
        `;
        return null;
      }
      const token = randomUUID();
      const updated = await tx`
        UPDATE indexing_jobs SET status = 'running', attempts = attempts + 1,
          lease_owner = ${owner}, lease_until = ${now + LEASE_MS},
          lease_token = ${token}, next_attempt_at = NULL
        WHERE workspace_id = ${workspaceId} AND id = ${rows[0]["id"]}
        RETURNING *
      `;
      return mapJob(updated[0]);
    });
  }

  async complete(job: IndexingJob, now: number): Promise<boolean> {
    return this.repo.withService(async (tx) => {
      const rows = await tx`
        UPDATE indexing_jobs SET status = 'done', done_at = ${now},
          lease_owner = NULL, lease_until = NULL, lease_token = NULL
        WHERE workspace_id = ${job.workspaceId}
          AND idempotency_key = ${job.idempotencyKey}
          AND status = 'running' AND lease_owner = ${job.leaseOwner ?? ""}
          AND lease_token = ${job.leaseToken ?? ""}
          AND lease_until > ${now}
        RETURNING id
      `;
      return rows.length > 0;
    });
  }

  async fail(job: IndexingJob, now: number): Promise<boolean> {
    return this.repo.withService(async (tx) => {
      const terminal = job.attempts >= job.maxAttempts;
      const rows = await tx`
        UPDATE indexing_jobs
          SET status = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'queued' END,
              lease_owner = NULL, lease_until = NULL, lease_token = NULL,
              next_attempt_at = ${terminal ? null : now + backoffMs(job.attempts)}
        WHERE workspace_id = ${job.workspaceId}
          AND idempotency_key = ${job.idempotencyKey}
          AND status = 'running' AND lease_owner = ${job.leaseOwner ?? ""}
          AND lease_token = ${job.leaseToken ?? ""}
          AND lease_until > ${now}
        RETURNING status
      `;
      if (!rows[0]) return false;
      return rows[0]["status"] === "failed";
    });
  }

  /**
   * Atomic publication: lock the job row, validate token + expiry,
   * revision and deletion fences, write evidence, record progress and
   * finish — all in one transaction. A lease-lost or expired worker
   * returns without writing anything.
   */
  async publish(job: IndexingJob, docs: MemoryDocument[], claims: AuthClaims, now: number): Promise<PublishResult> {
    return this.repo.withService(async (tx) => {
      const rows = await tx`
        SELECT * FROM indexing_jobs
        WHERE workspace_id = ${job.workspaceId} AND idempotency_key = ${job.idempotencyKey}
        FOR UPDATE
      `;
      const row = rows[0];
      if (!row) return { published: false, superseded: false };
      const fenced =
        row["status"] === "running" &&
        row["lease_owner"] === (job.leaseOwner ?? "") &&
        row["lease_token"] === (job.leaseToken ?? "") &&
        row["lease_token"] !== null &&
        Number(row["lease_until"] ?? 0) > now;
      if (!fenced) return { published: false, superseded: false };
      // Revision fence inside the same tx (indexing_sources + done jobs).
      const seen = await tx`
        SELECT MAX(revision) AS max_rev FROM (
          SELECT processed_revision AS revision FROM indexing_sources
          WHERE workspace_id = ${job.workspaceId} AND source_id = ${job.sourceId}
          UNION ALL
          SELECT revision FROM indexing_jobs
          WHERE workspace_id = ${job.workspaceId} AND source_id = ${job.sourceId} AND status = 'done'
        ) processed
      `;
      const maxRev = seen[0]?.["max_rev"];
      if (maxRev !== null && maxRev !== undefined && job.revision < Number(maxRev)) {
        await tx`
          UPDATE indexing_jobs SET status = 'done', done_at = ${now},
            lease_owner = NULL, lease_until = NULL, lease_token = NULL
          WHERE id = ${row["id"]}
        `;
        return { published: false, superseded: true };
      }
      // Evidence write in this tx (advisory lock + deletion fence included).
      await pgWriteEvidence(tx, claims, docs);
      await tx`
        INSERT INTO indexing_sources
          (workspace_id, source_id, processed_revision, processed_at)
        VALUES (${job.workspaceId}, ${job.sourceId}, ${job.revision}, ${now})
        ON CONFLICT (workspace_id, source_id) DO UPDATE
          SET processed_revision = GREATEST(indexing_sources.processed_revision, EXCLUDED.processed_revision),
              processed_at = EXCLUDED.processed_at
      `;
      await tx`
        UPDATE indexing_jobs SET status = 'done', done_at = ${now},
          lease_owner = NULL, lease_until = NULL, lease_token = NULL
        WHERE id = ${row["id"]}
      `;
      return { published: true, superseded: false };
    });
  }

  async processedRevision(workspaceId: string, sourceId: string): Promise<number | null> {
    return this.repo.withService(async (tx) => {
      const rows = await tx`
        SELECT MAX(revision) AS max_rev FROM (
          SELECT processed_revision AS revision FROM indexing_sources
          WHERE workspace_id = ${workspaceId} AND source_id = ${sourceId}
          UNION ALL
          SELECT revision FROM indexing_jobs
          WHERE workspace_id = ${workspaceId} AND source_id = ${sourceId} AND status = 'done'
        ) processed
      `;
      const value = rows[0]?.["max_rev"];
      return value === null || value === undefined ? null : Number(value);
    });
  }

  async recordProcessed(workspaceId: string, sourceId: string, revision: number, at: number): Promise<void> {
    await this.repo.withService(async (tx) => {
      await tx`
        INSERT INTO indexing_sources
          (workspace_id, source_id, processed_revision, processed_at)
        VALUES (${workspaceId}, ${sourceId}, ${revision}, ${at})
        ON CONFLICT (workspace_id, source_id) DO UPDATE
          SET processed_revision = GREATEST(indexing_sources.processed_revision, EXCLUDED.processed_revision),
              processed_at = EXCLUDED.processed_at
      `;
    });
  }

  async pendingWorkspaces(now: number): Promise<string[]> {
    return this.repo.withService(async (tx) => {
      const rows = await tx`
        SELECT DISTINCT workspace_id FROM indexing_jobs
        WHERE (next_attempt_at IS NULL OR next_attempt_at <= ${now})
          AND (status = 'queued' OR (status = 'running' AND lease_until < ${now}))
      `;
      return rows.map((r) => String(r["workspace_id"]));
    });
  }
}

/**
 * Executable ingest worker: loads the source through the authorised Repo
 * and segments it. Publication happens in the backend's atomic,
 * lease-token-fenced `publish` — this worker never writes evidence
 * itself, so a reclaimed or expired worker cannot publish late.
 * A source that no longer exists fails the job (retry then terminal).
 */
export function createIndexingWorker(
  backend: JobBackend,
  workspaceId: string,
  claims: AuthClaims,
  source: {
    meetingById(sourceId: string): Promise<import("@office/shared").Meeting | null>;
    milestoneById(sourceId: string): Promise<{ projectId: string; targetDate: string } | null>;
    taskById(sourceId: string): Promise<{ projectId: string | null; title: string; ownerId: string | null } | null>;
    commitmentById(sourceId: string): Promise<{ text: string } | null>;
  },
): IndexingWorker {
  return new IndexingWorker(backend, workspaceId, claims, async (job) => {
    const docs: MemoryDocument[] = [];
    // Dispatch on the job's recorded source type; legacy outbox rows may
    // still carry the table name (meetings/milestones/tasks/commitments).
    const rawType = job.sourceType as string;
    const kind = rawType === "meetings" ? "meeting"
      : rawType === "milestones" ? "milestone"
      : rawType === "tasks" ? "task"
      : rawType === "commitments" ? "commitment"
      : rawType;
    const meeting = kind === "meeting" ? await source.meetingById(job.sourceId) : null;
    if (meeting) {
      docs.push(...segmentMeeting(meeting).map((d) => ({ ...d, workspaceId, revision: job.revision })));
    } else if (kind === "milestone") {
      const milestone = await source.milestoneById(job.sourceId);
      if (milestone) {
        docs.push(recordDocument(workspaceId, "milestone", job.sourceId, job.revision, "current", `${milestone.targetDate} ${milestone.projectId}`));
      }
    } else if (kind === "task") {
      const task = await source.taskById(job.sourceId);
      if (task) {
        docs.push(recordDocument(workspaceId, "task", job.sourceId, job.revision, "current", `${task.title} ${task.ownerId ?? ""}`));
      }
    } else if (kind === "commitment") {
      const commitment = await source.commitmentById(job.sourceId);
      if (commitment) {
        docs.push(recordDocument(workspaceId, "commitment", job.sourceId, job.revision, "current", commitment.text));
      }
    } else {
      throw new Error(`unknown source type ${job.sourceType}`);
    }
    if (docs.length === 0) {
      // Revalidate authoritative source existence: a deleted or unknown
      // source never publishes (deleteDocuments also fences at the store).
      throw new Error(`unknown source ${job.sourceId}`);
    }
    if (claims.workspaceId !== workspaceId) {
      throw new UnauthorizedError("not a member of this workspace");
    }
    return docs;
  });
}

export function createMemoryPipeline(
  backend: JobBackend,
  workspaceId: string,
  claims: AuthClaims,
  source: {
    meetingById(sourceId: string): Promise<import("@office/shared").Meeting | null>;
    milestoneById(sourceId: string): Promise<{ projectId: string; targetDate: string } | null>;
    taskById(sourceId: string): Promise<{ projectId: string | null; title: string; ownerId: string | null } | null>;
    commitmentById(sourceId: string): Promise<{ text: string } | null>;
  },
): { worker: IndexingWorker; claims: AuthClaims } {
  const worker = createIndexingWorker(backend, workspaceId, claims, source);
  return { worker, claims };
}

export function meetingToDocuments(meeting: Parameters<typeof segmentMeeting>[0]): MemoryDocument[] {
  return segmentMeeting(meeting).map((d) => ({ ...d, workspaceId: "" }));
}

export { InMemoryJobBackend };
