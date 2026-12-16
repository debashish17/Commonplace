import { randomUUID } from "node:crypto";
import postgres, { type Sql } from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import { localSupabase } from "../db/local.js";
import { createPostgresRepo } from "../db/postgres.js";
import { LEASE_MS } from "./jobs.js";
import { SqlJobBackend } from "./sql.js";

vi.setConfig({ testTimeout: 30_000 });

/** Null when local Supabase is not reachable: the suite skips instead of failing. */
async function probeDatabase(): Promise<string | null> {
  let databaseUrl: string;
  try {
    databaseUrl = localSupabase().databaseUrl;
  } catch {
    return null;
  }
  const sql = postgres(databaseUrl, { connect_timeout: 5, max: 1 });
  try {
    await sql`SELECT 1`;
    return databaseUrl;
  } catch {
    return null;
  } finally {
    await sql.end();
  }
}

const DATABASE_URL = await probeDatabase();

describe.runIf(DATABASE_URL === null)("SQL job backend (skipped)", () => {
  it("needs local Supabase", () => {
    console.warn("[indexing] skipping: local Supabase is not reachable (`pnpm db:start`)");
  });
});

describe.runIf(DATABASE_URL !== null)("SQL job backend lifecycle", () => {
  let admin: Sql;
  const workspaces: string[] = [];

  async function workspace(): Promise<string> {
    const id = `idx-${randomUUID()}`;
    await admin`INSERT INTO workspaces (id, name) VALUES (${id}, 'indexing')`;
    workspaces.push(id);
    return id;
  }

  async function cleanup(): Promise<void> {
    if (workspaces.length > 0) {
      await admin`DELETE FROM indexing_sources WHERE workspace_id = ANY(${workspaces})`;
      await admin`DELETE FROM workspaces WHERE id = ANY(${workspaces})`;
      workspaces.length = 0;
    }
  }

  afterAll(async () => {
    await admin?.end();
  });

  it("enqueue -> claim -> complete leaves the job done (the connected repair)", async () => {
    admin = postgres(DATABASE_URL as string, { max: 1 });
    const repo = createPostgresRepo(DATABASE_URL as string);
    const backend = new SqlJobBackend(repo);
    const ws = await workspace();
    try {
      const enqueued = await backend.enqueue(ws, {
        id: "j1",
        sourceType: "meeting",
        sourceId: randomUUID(),
        revision: 1,
        contentHash: "h-complete",
        modelKey: "fake-1",
      });
      expect(enqueued.workspaceId).toBe(ws);
      expect(enqueued.sourceType).toBe("meeting");
      expect(enqueued.status).toBe("queued");
      const claimed = await backend.claim(ws, "review-worker", Date.now());
      expect(claimed?.status).toBe("running");
      expect(claimed?.workspaceId).toBe(ws);
      // The exact cloud-review probe: complete by the lease owner.
      expect(await backend.complete(claimed!, Date.now())).toBe(true);
      const jobs = await backend.list(ws);
      expect(jobs.map((j) => j.status)).toEqual(["done"]);
      // A second complete is fenced out (no longer running).
      expect(await backend.complete(claimed!, Date.now())).toBe(false);
      expect(await backend.list(ws).then((r) => r[0]?.status)).toBe("done");
    } finally {
      await repo.close();
      await cleanup();
    }
  }, 30_000);

  it("lost-lease workers cannot complete or fail someone else's job", async () => {
    admin = postgres(DATABASE_URL as string, { max: 1 });
    const repo = createPostgresRepo(DATABASE_URL as string);
    const backend = new SqlJobBackend(repo);
    const ws = await workspace();
    try {
      await backend.enqueue(ws, {
        id: "j2", sourceType: "task", sourceId: randomUUID(),
        revision: 1, contentHash: "h-lease", modelKey: "fake-1",
      });
      const claimed = await backend.claim(ws, "worker-a", Date.now());
      expect(claimed?.leaseOwner).toBe("worker-a");
      // Forged stale copies: wrong owner, wrong workspace.
      expect(await backend.complete({ ...claimed!, leaseOwner: "worker-b" }, Date.now())).toBe(false);
      expect(await backend.complete({ ...claimed!, workspaceId: "other-ws" }, Date.now())).toBe(false);
      expect(await backend.fail({ ...claimed!, leaseOwner: "worker-b" }, Date.now())).toBe(false);
      const rows = await admin`SELECT status FROM indexing_jobs WHERE workspace_id = ${ws}`;
      expect(rows.map((r) => r["status"])).toEqual(["running"]);
      // The true owner can still finish.
      expect(await backend.complete(claimed!, Date.now())).toBe(true);
      expect((await backend.list(ws))[0]?.status).toBe("done");
    } finally {
      await repo.close();
      await cleanup();
    }
  }, 30_000);

  it("fail requeues within bounds and fails terminally at the limit, owner-fenced", async () => {
    admin = postgres(DATABASE_URL as string, { max: 1 });
    const repo = createPostgresRepo(DATABASE_URL as string);
    const backend = new SqlJobBackend(repo);
    const ws = await workspace();
    try {
      await backend.enqueue(ws, {
        id: "j3", sourceType: "task", sourceId: randomUUID(),
        revision: 1, contentHash: "h-fail", modelKey: "fake-1",
      });
      // Injected clock: fail sets a backoff, so the next claim must use a
      // `now` past next_attempt_at (like a poller tick after the backoff).
      let now = Date.now();
      const claimed = await backend.claim(ws, "w1", now);
      expect(await backend.fail(claimed!, now)).toBe(false);
      const queued = (await backend.list(ws))[0];
      expect(queued?.status).toBe("queued");
      expect(queued?.nextAttemptAt).toBeGreaterThan(now);
      // Backoff is enforced: the job is not claimable yet.
      expect(await backend.claim(ws, "w2", now + 100)).toBeNull();
      // Exhaust attempts: claim + fail to the max (3 attempts recorded).
      // Attempts 2: still requeued. Attempts 3: terminally failed.
      for (let i = 1; i <= 2; i += 1) {
        now += 30_000;
        const c = await backend.claim(ws, "w2", now);
        expect(c).not.toBeNull();
        const gaveUp = await backend.fail(c!, now);
        expect(gaveUp).toBe(i === 2);
      }
      expect((await backend.list(ws))[0]?.status).toBe("failed");
      // A terminally failed job is never claimed again.
      expect(await backend.claim(ws, "w3", Date.now() + 90_000)).toBeNull();
    } finally {
      await repo.close();
      await cleanup();
    }
  }, 30_000);

  it("expired leases are reclaimable; the crashed worker cannot finish afterwards", async () => {
    admin = postgres(DATABASE_URL as string, { max: 1 });
    const repo = createPostgresRepo(DATABASE_URL as string);
    const backend = new SqlJobBackend(repo);
    const ws = await workspace();
    try {
      await backend.enqueue(ws, {
        id: "j4", sourceType: "task", sourceId: randomUUID(),
        revision: 1, contentHash: "h-reclaim", modelKey: "fake-1",
      });
      const first = await backend.claim(ws, "crashed", Date.now());
      expect(first?.leaseUntil).toBeGreaterThan(0);
      // Simulate the worker dying: lease expiry passes.
      expect(await backend.claim(ws, "nobody", Date.now() + 100)).toBeNull();
      const reclaimed = await backend.claim(ws, "recoverer", Date.now() + 60_000);
      expect(reclaimed?.leaseOwner).toBe("recoverer");
      // The crashed worker wakes up and tries to finish: fenced out.
      expect(await backend.complete(first!, Date.now() + 61_000)).toBe(false);
      expect((await backend.list(ws))[0]?.status).toBe("running");
      expect(await backend.complete(reclaimed!, Date.now() + 62_000)).toBe(true);
    } finally {
      await repo.close();
      await cleanup();
    }
  }, 30_000);

  it("survives restart: a fresh backend instance sees the same rows", async () => {
    admin = postgres(DATABASE_URL as string, { max: 1 });
    const repo = createPostgresRepo(DATABASE_URL as string);
    const before = new SqlJobBackend(repo);
    const ws = await workspace();
    try {
      await before.enqueue(ws, {
        id: "j5", sourceType: "meeting", sourceId: randomUUID(),
        revision: 1, contentHash: "h-restart", modelKey: "fake-1",
      });
      const after = new SqlJobBackend(repo);
      const claimed = await after.claim(ws, "new-process", Date.now());
      expect(claimed?.contentHash).toBe("h-restart");
      expect(await after.complete(claimed!, Date.now())).toBe(true);
      expect(await after.processedRevision(ws, claimed!.sourceId)).toBe(1);
      // recordProcessed is monotonic and durable.
      await after.recordProcessed(ws, claimed!.sourceId, 5, Date.now());
      await after.recordProcessed(ws, claimed!.sourceId, 3, Date.now());
      expect(await before.processedRevision(ws, claimed!.sourceId)).toBe(5);
    } finally {
      await repo.close();
      await cleanup();
    }
  }, 30_000);

  it("an expired lease with no reclaim cannot complete", async () => {
    admin = postgres(DATABASE_URL as string, { max: 1 });
    const repo = createPostgresRepo(DATABASE_URL as string);
    const backend = new SqlJobBackend(repo);
    const ws = await workspace();
    try {
      await backend.enqueue(ws, {
        id: "j-exp", sourceType: "task", sourceId: randomUUID(),
        revision: 1, contentHash: "h-expire", modelKey: "fake-1",
      });
      const claimed = await backend.claim(ws, "slow", Date.now());
      expect(claimed?.leaseToken).toBeTruthy();
      // Nobody reclaims it; the lease simply expires. Completion must
      // be refused despite the owner/token still matching the row.
      expect(await backend.complete(claimed!, Date.now() + LEASE_MS + 1000)).toBe(false);
      expect((await backend.list(ws))[0]?.status).toBe("running");
      // The job is claimable again after expiry, with a new token.
      const retry = await backend.claim(ws, "w2", Date.now() + LEASE_MS + 2000);
      expect(retry?.leaseToken).not.toBe(claimed?.leaseToken);
      expect(await backend.complete(retry!, Date.now() + LEASE_MS + 3000)).toBe(true);
    } finally {
      await repo.close();
      await cleanup();
    }
  }, 30_000);

  it("repeated crashes are bounded by max_attempts at claim time", async () => {
    admin = postgres(DATABASE_URL as string, { max: 1 });
    const repo = createPostgresRepo(DATABASE_URL as string);
    const backend = new SqlJobBackend(repo);
    const ws = await workspace();
    try {
      await backend.enqueue(ws, {
        id: "j-crash", sourceType: "task", sourceId: randomUUID(),
        revision: 1, contentHash: "h-crash", modelKey: "fake-1",
      });
      // Four crash cycles: attempt 4 must never be handed out.
      let now = Date.now();
      for (let cycle = 1; cycle <= 4; cycle += 1) {
        const claimed = await backend.claim(ws, `crashing-${cycle}`, now);
        if (cycle <= 3) {
          expect(claimed?.attempts).toBe(cycle);
        } else {
          expect(claimed).toBeNull();
        }
        now += LEASE_MS + 1000;
      }
      const job = (await backend.list(ws))[0];
      expect(job?.status).toBe("failed");
      expect(job?.attempts).toBe(3);
      expect(job?.maxAttempts).toBe(3);
      // Still not claimable forever after.
      expect(await backend.claim(ws, "later", now + 60_000)).toBeNull();
    } finally {
      await repo.close();
      await cleanup();
    }
  }, 30_000);

  it("scopes by workspace: same idempotency key in two workspaces stays independent", async () => {
    admin = postgres(DATABASE_URL as string, { max: 1 });
    const repo = createPostgresRepo(DATABASE_URL as string);
    const backend = new SqlJobBackend(repo);
    const a = await workspace();
    const b = await workspace();
    try {
      const job = {
        sourceType: "meeting" as const, sourceId: randomUUID(),
        revision: 1, contentHash: "h-shared", modelKey: "fake-1",
      };
      const inA = await backend.enqueue(a, { id: "a", ...job });
      const inB = await backend.enqueue(b, { id: "b", ...job });
      // Same content hash -> same idempotency key, different rows.
      expect(inA.idempotencyKey).toBe(inB.idempotencyKey);
      expect(inA.id).not.toBe(inB.id);
      expect((await backend.list(a))).toHaveLength(1);
      expect((await backend.list(b))).toHaveLength(1);
      const claimedA = await backend.claim(a, "w-a", Date.now());
      expect(await backend.complete(claimedA!, Date.now())).toBe(true);
      expect((await backend.list(a))[0]?.status).toBe("done");
      expect((await backend.list(b))[0]?.status).toBe("queued");
    } finally {
      await repo.close();
      await cleanup();
    }
  }, 30_000);
});
