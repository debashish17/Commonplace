import { randomUUID } from "node:crypto";
import type { AuthClaims, ProposedChange } from "@office/shared";
import postgres, { type Sql } from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import { localSupabase } from "../db/local.js";
import { createPostgresRepo } from "../db/postgres.js";
import { createPostgresMemoryStore } from "../memory/postgres.js";
import { recordDocument } from "../memory/documents.js";
import { IndexingWorker } from "./jobs.js";
import { createIndexingWorker, SqlJobBackend } from "./sql.js";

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

describe.runIf(DATABASE_URL === null)("Postgres indexing flow (skipped)", () => {
  it("needs local Supabase", () => {
    console.warn("[flow] skipping: local Supabase is not reachable (`pnpm db:start`)");
  });
});

describe.runIf(DATABASE_URL !== null)("Postgres approval -> outbox -> worker -> evidence -> FTS", () => {
  let admin: Sql;
  const workspaces: string[] = [];

  interface Fixture {
    workspaceId: string;
    claims: AuthClaims;
    projectId: string;
    milestoneId: string;
    meetingId: string;
  }

  async function makeFixture(): Promise<Fixture> {
    const workspaceId = `flow-${randomUUID()}`;
    const userId = randomUUID();
    const accountId = randomUUID();
    const projectId = randomUUID();
    const milestoneId = randomUUID();
    const meetingId = randomUUID();
    await admin`INSERT INTO workspaces (id, name) VALUES (${workspaceId}, 'flow')`;
    await admin`INSERT INTO memberships (workspace_id, user_id, role)
      VALUES (${workspaceId}, ${userId}, 'member')`;
    await admin`INSERT INTO accounts (id, workspace_id, name, deal_stage, owner_id)
      VALUES (${accountId}, ${workspaceId}, 'Acme', 'Negotiation', ${userId})`;
    await admin`INSERT INTO projects (id, workspace_id, account_id, name, owner_id)
      VALUES (${projectId}, ${workspaceId}, ${accountId}, 'Widgets', ${userId})`;
    await admin`INSERT INTO milestones (id, workspace_id, project_id, name, target_date, status)
      VALUES (${milestoneId}, ${workspaceId}, ${projectId}, 'Go-live', '2026-11-15', 'upcoming')`;
    await admin`INSERT INTO meetings (id, workspace_id, zone_id, started_at, transcript, summary, decisions)
      VALUES (${meetingId}, ${workspaceId}, 'acme_room', ${Date.now()}, 'Maya: Go-live moved to Friday.', 'Go-live moves.', '[]')`;
    workspaces.push(workspaceId);
    return { workspaceId, claims: { userId, name: "flow", workspaceId }, projectId, milestoneId, meetingId };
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

  function milestoneChange(fx: Fixture): ProposedChange {
    return {
      id: randomUUID(),
      type: "milestone_date",
      status: "pending",
      targetId: fx.milestoneId,
      before: { targetDate: "2026-11-15" },
      after: { targetDate: "2026-11-22" },
      needsReview: false,
      sourceMeetingId: fx.meetingId,
    };
  }

  it("refuses atomic publication after the indexing member is revoked", async () => {
    admin = postgres(DATABASE_URL as string, { max: 1 });
    const repo = createPostgresRepo(DATABASE_URL as string);
    const backend = new SqlJobBackend(repo);
    const fx = await makeFixture();
    try {
      await backend.enqueue(fx.workspaceId, {
        id: randomUUID(), sourceType: "meeting", sourceId: fx.meetingId,
        revision: 1, contentHash: "revoked", modelKey: "fake-1",
      });
      const job = (await backend.claim(fx.workspaceId, "review", Date.now()))!;
      await admin`DELETE FROM memberships WHERE workspace_id = ${fx.workspaceId} AND user_id = ${fx.claims.userId}`;
      await expect(backend.publish(job, [
        recordDocument(fx.workspaceId, "meeting", fx.meetingId, 1, "statement", "must not publish"),
      ], fx.claims, Date.now())).rejects.toThrow("not a member");
      expect(await admin`SELECT id FROM evidence_documents WHERE workspace_id = ${fx.workspaceId}`).toHaveLength(0);
      expect(await admin`SELECT source_id FROM indexing_sources WHERE workspace_id = ${fx.workspaceId}`).toHaveLength(0);
      expect((await backend.list(fx.workspaceId))[0]?.status).toBe("running");
    } finally {
      await repo.close();
      await cleanup();
    }
  });

  it("runs the full approval -> outbox -> worker -> evidence -> SQL retrieval flow", async () => {
    admin = postgres(DATABASE_URL as string, { max: 1 });
    const repo = createPostgresRepo(DATABASE_URL as string);
    const backend = new SqlJobBackend(repo);
    const store = createPostgresMemoryStore(repo);
    const fx = await makeFixture();
    try {
      // 1. Approval: applied state + transactional outbox row (real revision).
      const change = milestoneChange(fx);
      await repo.saveChanges(fx.claims, [change]);
      await repo.approveChange(fx.claims, change.id);
      expect((await repo.milestone(fx.claims, fx.milestoneId))?.targetDate).toBe("2026-11-22");
      const jobs = await backend.list(fx.workspaceId);
      // Proposal job (rev 1, indexes pre-approval state) + approval job (rev 2).
      expect(jobs.length).toBe(2);
      const approvalJob = jobs.find((j) => j.revision === 2);
      expect(approvalJob?.workspaceId).toBe(fx.workspaceId);
      expect(approvalJob?.sourceType).toBe("milestone");
      expect(approvalJob?.sourceId).toBe(fx.milestoneId);
      expect(approvalJob?.status).toBe("queued");

      // 2. Worker drain: both jobs finish (rev 1 may be skipped as
      // superseded if rev 2 claimed first); no job is left queued/running.
      const source = {
        meetingById: (id: string) => repo.meeting(fx.claims, id),
        milestoneById: (id: string) => repo.milestone(fx.claims, id),
        taskById: async () => null,
        commitmentById: async () => null,
      };
      const worker = createIndexingWorker(backend, fx.workspaceId, fx.claims, source);
      const result = await worker.drain(10);
      expect(result.failed).toBe(0);
      expect(result.done + result.skipped).toBe(2);
      expect((await backend.list(fx.workspaceId)).every((j) => j.status === "done")).toBe(true);
      expect(await backend.processedRevision(fx.workspaceId, fx.milestoneId)).toBe(2);

      // 3. Evidence: only the current approved revision is retrievable,
      // and SQL full-text search finds the new date (not the old one).
      const docs = await store.documents(fx.claims);
      const milestoneDocs = docs.filter((d) => d.sourceId === fx.milestoneId);
      expect(milestoneDocs).toHaveLength(1);
      expect(milestoneDocs[0]?.revision).toBe(2);
      expect(milestoneDocs[0]?.text).toContain("2026-11-22");
      const hits = await store.searchFts!(fx.claims, "2026-11-22", 10);
      expect(hits.some((h) => h.sourceId === fx.milestoneId && h.revision === 2)).toBe(true);
      const stale = await store.searchFts!(fx.claims, "2026-11-15", 10);
      expect(stale.some((h) => h.text.includes("2026-11-15"))).toBe(false);

      // 4. Authorisation: a foreign workspace sees nothing.
      const other = await makeFixture();
      try {
        expect(await store.documents(other.claims)).toEqual([]);
        expect(await store.searchFts!(other.claims, "2026-11-22", 10)).toEqual([]);
        expect(await backend.list(other.workspaceId)).toEqual([]);
      } finally {
        await repo.close();
      }
    } finally {
      await cleanup();
    }
  }, 30_000);

  it("late older-revision worker work cannot overwrite newer evidence", async () => {
    admin = postgres(DATABASE_URL as string, { max: 1 });
    const repo = createPostgresRepo(DATABASE_URL as string);
    const backend = new SqlJobBackend(repo);
    const store = createPostgresMemoryStore(repo);
    const fx = await makeFixture();
    try {
      // Publish rev 2, then a late rev-1 job with a different hash.
      await backend.enqueue(fx.workspaceId, {
        id: "new", sourceType: "milestone", sourceId: fx.milestoneId,
        revision: 2, contentHash: "h-new", modelKey: "fake-1",
      });
      const worker = new IndexingWorker(backend, fx.workspaceId, fx.claims, async (job) => [
        recordDocument(fx.workspaceId, "milestone", job.sourceId, job.revision, "current", `text rev${job.revision} words`),
      ]);
      expect((await worker.drain(10)).done).toBe(1);
      await backend.enqueue(fx.workspaceId, {
        id: "old", sourceType: "milestone", sourceId: fx.milestoneId,
        revision: 1, contentHash: "h-old", modelKey: "fake-1",
      });
      const lateResult = await worker.drain(10);
      expect(lateResult.done).toBe(0);
      expect(lateResult.skipped).toBe(1);
      const docs = (await store.documents(fx.claims)).filter((d) => d.sourceId === fx.milestoneId);
      expect(docs).toHaveLength(1);
      expect(docs[0]?.revision).toBe(2);
      expect(docs[0]?.text).toContain("rev2");
    } finally {
      await repo.close();
      await cleanup();
    }
  }, 30_000);

  it("shorter replacements drop trailing chunks; deleted sources stay deleted", async () => {
    admin = postgres(DATABASE_URL as string, { max: 1 });
    const repo = createPostgresRepo(DATABASE_URL as string);
    const store = createPostgresMemoryStore(repo);
    const fx = await makeFixture();
    const sourceId = randomUUID();
    await admin`INSERT INTO meetings (id, workspace_id, zone_id, started_at, transcript, summary, decisions)
      VALUES (${sourceId}, ${fx.workspaceId}, 'z', ${Date.now()}, 'x', 'y', '[]')`;
    try {
      await store.upsertDocuments(fx.claims, [
        { id: `${sourceId}:0`, workspaceId: fx.workspaceId, sourceType: "meeting", sourceId, revision: 1, authority: "statement", text: "alpha bravo", speaker: null, startOffset: 0, endOffset: 1, occurredAt: null, contentHash: "c0" },
        { id: `${sourceId}:1`, workspaceId: fx.workspaceId, sourceType: "meeting", sourceId, revision: 1, authority: "statement", text: "charlie delta", speaker: null, startOffset: 2, endOffset: 3, occurredAt: null, contentHash: "c1" },
      ]);
      expect(await store.documents(fx.claims)).toHaveLength(2);
      // Newer, shorter revision: the trailing chunk must go.
      await store.upsertDocuments(fx.claims, [
        { id: `${sourceId}:0`, workspaceId: fx.workspaceId, sourceType: "meeting", sourceId, revision: 2, authority: "statement", text: "alpha only", speaker: null, startOffset: 0, endOffset: 1, occurredAt: null, contentHash: "c2" },
      ]);
      const replaced = await store.documents(fx.claims);
      expect(replaced).toHaveLength(1);
      expect(replaced[0]?.text).toBe("alpha only");
      expect(replaced[0]?.revision).toBe(2);
      // Delete, then a late same-revision write: must stay dead.
      await store.deleteDocuments(fx.claims, sourceId);
      expect(await store.documents(fx.claims)).toEqual([]);
      await store.upsertDocuments(fx.claims, [
        { id: `${sourceId}:0`, workspaceId: fx.workspaceId, sourceType: "meeting", sourceId, revision: 2, authority: "statement", text: "zombie", speaker: null, startOffset: 0, endOffset: 1, occurredAt: null, contentHash: "c3" },
      ]);
      expect(await store.documents(fx.claims)).toEqual([]);
      expect(await store.searchFts!(fx.claims, "zombie", 10)).toEqual([]);
    } finally {
      await repo.close();
      await cleanup();
    }
  }, 30_000);

  it("a new meeting's outbox job indexes its transcript via FTS", async () => {
    admin = postgres(DATABASE_URL as string, { max: 1 });
    const repo = createPostgresRepo(DATABASE_URL as string);
    const backend = new SqlJobBackend(repo);
    const store = createPostgresMemoryStore(repo);
    const fx = await makeFixture();
    try {
      const meeting = await repo.createMeeting(fx.claims, {
        zoneId: "acme_room",
        transcript: "Maya: The quadrant refresh deadline is Thursday.",
        summary: "Quadrant refresh.",
        decisions: [],
      });
      const jobs = await backend.list(fx.workspaceId);
      expect(jobs.some((j) => j.sourceId === meeting.id && j.workspaceId === fx.workspaceId)).toBe(true);
      const worker = createIndexingWorker(backend, fx.workspaceId, fx.claims, {
        meetingById: (id: string) => repo.meeting(fx.claims, id),
        milestoneById: async () => null,
        taskById: async () => null,
        commitmentById: async () => null,
      });
      expect((await worker.drain(10)).done).toBe(1);
      const hits = await store.searchFts!(fx.claims, "quadrant refresh", 10);
      expect(hits.some((h) => h.sourceId === meeting.id)).toBe(true);
      const ids = new Set(hits.map((h) => h.id));
      expect(ids.size).toBe(hits.length);
    } finally {
      await repo.close();
      await cleanup();
    }
  }, 30_000);

  it("overlapping workers: a reclaimed worker's paused publication writes nothing", async () => {
    admin = postgres(DATABASE_URL as string, { max: 1 });
    const repo = createPostgresRepo(DATABASE_URL as string);
    const backend = new SqlJobBackend(repo);
    const store = createPostgresMemoryStore(repo);
    const fx = await makeFixture();
    try {
      await backend.enqueue(fx.workspaceId, {
        id: "overlap", sourceType: "milestone", sourceId: fx.milestoneId,
        revision: 1, contentHash: "h-overlap", modelKey: "fake-1",
      });
      const started = Date.now();
      // Worker A claims, then "pauses" (its lease expires before publish).
      const jobA = await backend.claim(fx.workspaceId, "worker-a", started);
      expect(jobA?.leaseToken).toBeTruthy();
      // Worker B reclaims after expiry, with a different token.
      const jobB = await backend.claim(fx.workspaceId, "worker-b", started + 10_000);
      expect(jobB?.leaseToken).toBeTruthy();
      expect(jobB?.leaseToken).not.toBe(jobA?.leaseToken);
      // A finally publishes: fenced out — nothing is written.
      const staleAttempt = await backend.publish(jobA!, [
        recordDocument(fx.workspaceId, "milestone", fx.milestoneId, 1, "current", "stale worker words"),
      ], fx.claims, started + 11_000);
      expect(staleAttempt).toEqual({ published: false, superseded: false });
      expect(await store.documents(fx.claims)).toEqual([]);
      expect((await backend.list(fx.workspaceId))[0]?.status).toBe("running");
      // B publishes for real.
      const freshAttempt = await backend.publish(jobB!, [
        recordDocument(fx.workspaceId, "milestone", fx.milestoneId, 1, "current", "fresh worker words"),
      ], fx.claims, started + 12_000);
      expect(freshAttempt).toEqual({ published: true, superseded: false });
      const docs = await store.documents(fx.claims);
      expect(docs).toHaveLength(1);
      expect(docs[0]?.text).toContain("fresh worker");
      expect((await backend.list(fx.workspaceId))[0]?.status).toBe("done");
      // A forged token (owner collision simulation) still publishes nothing.
      await backend.enqueue(fx.workspaceId, {
        id: "overlap-2", sourceType: "milestone", sourceId: fx.milestoneId,
        revision: 2, contentHash: "h-overlap-2", modelKey: "fake-1",
      });
      const jobC = await backend.claim(fx.workspaceId, "worker-c", started + 20_000);
      const forged = await backend.publish({ ...jobC!, leaseToken: "forged-token" }, [
        recordDocument(fx.workspaceId, "milestone", fx.milestoneId, 2, "current", "forged words"),
      ], fx.claims, started + 21_000);
      expect(forged.published).toBe(false);
      expect((await store.documents(fx.claims)).every((d) => !d.text.includes("forged"))).toBe(true);
    } finally {
      await repo.close();
      await cleanup();
    }
  }, 30_000);

  it("deletion persists: before first index and with new chunk ids afterwards", async () => {
    admin = postgres(DATABASE_URL as string, { max: 1 });
    const repo = createPostgresRepo(DATABASE_URL as string);
    const store = createPostgresMemoryStore(repo);
    const fx = await makeFixture();
    const ghostId = randomUUID();
    try {
      // Delete before any chunks ever existed: the marker must persist.
      await store.deleteDocuments(fx.claims, ghostId);
      const marker = await admin`
        SELECT deleted FROM indexing_sources
        WHERE workspace_id = ${fx.workspaceId} AND source_id = ${ghostId}
      `;
      expect(marker[0]?.["deleted"]).toBe(true);
      await store.upsertDocuments(fx.claims, [
        { id: `${ghostId}:new0`, workspaceId: fx.workspaceId, sourceType: "meeting", sourceId: ghostId, revision: 1, authority: "statement", text: "ghost words", speaker: null, startOffset: 0, endOffset: 1, occurredAt: null, contentHash: "g0" },
      ]);
      expect(await store.documents(fx.claims)).toEqual([]);
      // A higher revision with brand-new chunk ids stays blocked too.
      await store.upsertDocuments(fx.claims, [
        { id: `${ghostId}:new9`, workspaceId: fx.workspaceId, sourceType: "meeting", sourceId: ghostId, revision: 9, authority: "statement", text: "ghost later", speaker: null, startOffset: 0, endOffset: 1, occurredAt: null, contentHash: "g9" },
      ]);
      expect(await store.documents(fx.claims)).toEqual([]);
      expect(await store.searchFts!(fx.claims, "ghost", 10)).toEqual([]);
    } finally {
      await repo.close();
      await cleanup();
    }
  }, 30_000);

  it("a job whose source no longer exists never publishes; retries are bounded", async () => {
    admin = postgres(DATABASE_URL as string, { max: 1 });
    const repo = createPostgresRepo(DATABASE_URL as string);
    const backend = new SqlJobBackend(repo);
    const store = createPostgresMemoryStore(repo);
    const fx = await makeFixture();
    try {
      await backend.enqueue(fx.workspaceId, {
        id: "ghost-job", sourceType: "meeting", sourceId: randomUUID(),
        revision: 1, contentHash: "h-ghost", modelKey: "fake-1",
      });
      const worker = createIndexingWorker(backend, fx.workspaceId, fx.claims, {
        meetingById: async () => null,
        milestoneById: async () => null,
        taskById: async () => null,
        commitmentById: async () => null,
      });
      // The build fails (source gone): backoff requeue, then terminal.
      const first = await worker.drain(10);
      expect(first.done).toBe(0);
      expect(await store.documents(fx.claims)).toEqual([]);
      expect((await backend.list(fx.workspaceId))[0]?.status).toBe("queued");
      // Exhaust attempts through the failure path with clock injection.
      let now = Date.now() + 60_000;
      for (let i = 0; i < 2; i += 1) {
        const claimed = await backend.claim(fx.workspaceId, "w", now);
        expect(claimed).not.toBeNull();
        const gaveUp = await backend.fail(claimed!, now);
        expect(gaveUp).toBe(i === 1);
        now += 60_000;
      }
      expect((await backend.list(fx.workspaceId))[0]?.status).toBe("failed");
    } finally {
      await repo.close();
      await cleanup();
    }
  }, 30_000);
});
