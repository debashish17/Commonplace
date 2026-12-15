import type { AuthClaims } from "@office/shared";
import type { Deps } from "../deps.js";
import { PostgresRepo } from "../db/postgres.js";
import { createIndexingWorker } from "./sql.js";
import type { JobBackend } from "./jobs.js";

/**
 * Production indexing poller (Phase 1 connected repair).
 *
 * One bounded in-process loop: find workspaces with claimable jobs,
 * drain each with a per-workspace worker whose claims are a real
 * workspace member (the first membership row, resolved server-side),
 * repeat. Runs only under the V2 flag with Postgres; the approvals
 * that enqueue the jobs still land transactionally without it.
 * No overlap: a busy loop is skipped, never stacked.
 */
export interface IndexingPoller {
  stop(): void;
}

export function startIndexingPoller(
  deps: Deps,
  intervalMs = 1000,
): IndexingPoller {
  const repo = deps.repo;
  const backend: JobBackend | undefined = deps.indexing?.backend;
  const store = deps.memory;
  if (!(repo instanceof PostgresRepo) || !backend || !store) {
    return { stop: () => undefined };
  }
  const pgRepo: PostgresRepo = repo;
  // The poller runs only against Postgres here; the in-memory backend
  // gets its store bound in deps (its publish path requires one).
  let running = true;
  let active = false;
  const timer: ReturnType<typeof setInterval> | undefined = setInterval(() => {
    void tick();
  }, intervalMs);
  if (timer && typeof timer.unref === "function") timer.unref();

  async function tick(): Promise<void> {
    if (!running || active) return;
    active = true;
    try {
      const workspaces = await backend!.pendingWorkspaces(Date.now()).catch(() => [] as string[]);
      for (const workspaceId of workspaces) {
        if (!running) break;
        await drainWorkspace(workspaceId).catch(() => undefined);
      }
    } finally {
      active = false;
    }
  }

  async function drainWorkspace(workspaceId: string): Promise<void> {
    // Service claims: the first member of the workspace. Membership is
    // re-checked by the store write, so a workspace without members
    // simply yields no worker.
    const claims = await pgRepo.withService(async (tx) => {
      const rows = await tx`
        SELECT m.user_id, COALESCE(p.name, m.user_id) AS name
        FROM memberships m
        LEFT JOIN profiles p ON p.id::text = m.user_id
        WHERE m.workspace_id = ${workspaceId}
        ORDER BY m.user_id LIMIT 1
      `;
      const row = rows[0];
      if (!row) return null;
      const found: AuthClaims = { userId: String(row["user_id"]), name: String(row["name"]), workspaceId };
      return found;
    });
    if (!claims) return;
    const source = {
      // Service read: worker claims need not be live-session participants (V2-3B.2).
      meetingById: (id: string) => pgRepo.meetingByIdInternal(workspaceId, id),
      milestoneById: (id: string) => repo.milestone(claims, id),
      taskById: (id: string) => repo.task(claims, id),
      commitmentById: (id: string) => repo.commitment(claims, id),
    };
    const worker = createIndexingWorker(backend!, workspaceId, claims, source);
    await worker.drain(50);
  }

  return {
    stop() {
      running = false;
      if (timer) clearInterval(timer);
    },
  };
}
