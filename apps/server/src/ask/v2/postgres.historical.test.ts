import { randomUUID } from "node:crypto";
import type { AuthClaims } from "@office/shared";
import postgres, { type Sql } from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { askV2Question } from "./pipeline.js";
import { localSupabase } from "../../db/local.js";
import { createPostgresRepo, PostgresRepo } from "../../db/postgres.js";

async function probeDatabase(): Promise<string | null> {
  const explicitUrl = process.env.DATABASE_URL ?? process.env.DB_URL;
  let databaseUrl: string;
  try {
    databaseUrl = explicitUrl || localSupabase().databaseUrl;
  } catch {
    if (explicitUrl) throw new Error("Configured historical-test database is unreachable; check connection access (credentials omitted)");
    return null;
  }
  const sql = postgres(databaseUrl, { connect_timeout: 5, max: 1 });
  try {
    await sql`SELECT 1`;
    return databaseUrl;
  } catch {
    if (explicitUrl) throw new Error("Configured historical-test database is unreachable; check connection access (credentials omitted)");
    return null;
  } finally {
    await sql.end();
  }
}

const DATABASE_URL = await probeDatabase();

if (DATABASE_URL === null) {
  console.warn("[postgres-historical] five real database tests skipped: no reachable configured database");
}

describe.runIf(DATABASE_URL !== null)("Postgres historical Ask — real snapshots/RLS/freshness", () => {
  let repo: PostgresRepo;
  let admin: Sql;
  const workspaces: string[] = [];

  interface Fx {
    workspaceId: string;
    userA: string;
    userB: string;
    claimsA: AuthClaims;
    claimsB: AuthClaims;
    projectAlpha: string;
    milestoneAlpha: string;
    projectBeta: string;
    milestoneBeta: string;
    meetingId: string;
  }

  async function makeFx(tag: string): Promise<Fx> {
    const workspaceId = `hist-${tag}-${randomUUID()}`;
    const userA = randomUUID();
    const userB = randomUUID();
    const accountId = randomUUID();
    const projectAlpha = randomUUID();
    const milestoneAlpha = randomUUID();
    const projectBeta = randomUUID();
    const milestoneBeta = randomUUID();
    const meetingId = randomUUID();
    await admin`INSERT INTO workspaces (id, name) VALUES (${workspaceId}, ${tag})`;
    workspaces.push(workspaceId);
    await admin`INSERT INTO memberships (workspace_id, user_id, role) VALUES (${workspaceId}, ${userA}, 'member'), (${workspaceId}, ${userB}, 'member')`;
    await admin`INSERT INTO accounts (id, workspace_id, name, deal_stage, owner_id) VALUES (${accountId}, ${workspaceId}, 'Acme', 'Negotiation', ${userA})`;
    await admin`INSERT INTO projects (id, workspace_id, account_id, name, owner_id) VALUES (${projectAlpha}, ${workspaceId}, ${accountId}, 'Alpha', ${userA}), (${projectBeta}, ${workspaceId}, ${accountId}, 'Beta', ${userA})`;
    await admin`INSERT INTO milestones (id, workspace_id, project_id, name, target_date, status) VALUES (${milestoneAlpha}, ${workspaceId}, ${projectAlpha}, 'Go-live', '2026-11-01', 'upcoming'), (${milestoneBeta}, ${workspaceId}, ${projectBeta}, 'Go-live', '2026-11-10', 'upcoming')`;
    await admin`INSERT INTO meetings (id, workspace_id, zone_id, started_at, transcript, summary, decisions) VALUES (${meetingId}, ${workspaceId}, 'project_room', ${Date.now()}, 'synthetic', 'Alpha Go-live discussions', '[]')`;
    // Also need tasks for blocker/owner demo (not strictly needed for history, but for completeness)
    const taskId = randomUUID();
    await admin`INSERT INTO tasks (id, workspace_id, project_id, title, owner_id, status, blocked_reason) VALUES (${taskId}, ${workspaceId}, ${projectAlpha}, 'Backend API', ${userB}, 'blocked', 'Waiting on vendor')`;
    return {
      workspaceId, userA, userB,
      claimsA: { userId: userA, name: "Maya", workspaceId },
      claimsB: { userId: userB, name: "Arjun", workspaceId },
      projectAlpha, milestoneAlpha, projectBeta, milestoneBeta, meetingId,
    };
  }

  beforeAll(() => {
    repo = createPostgresRepo(DATABASE_URL as string);
    admin = postgres(DATABASE_URL as string, { max: 1 });
  });

  afterEach(async () => {
    if (workspaces.length > 0) {
      await admin`DELETE FROM workspaces WHERE id = ANY(${workspaces})`;
      workspaces.length = 0;
    }
  });

  afterAll(async () => {
    await repo.close();
    await admin.end();
  });

  it("initial + two approvals with actual before/after and revisions; as-of between and after; preserves current after historical", async () => {
    const fx = await makeFx("asof-cycle");
    // First approval at known time
    const change1 = randomUUID();
    await repo.saveChanges(fx.claimsA, [{ id: change1, type: "milestone_date", status: "pending", targetId: fx.milestoneAlpha, before: { targetDate: "2026-11-01" }, after: { targetDate: "2026-11-15" }, needsReview: true, sourceMeetingId: fx.meetingId }]);
    // Ensure distinct timestamps
    await new Promise((r) => setTimeout(r, 10));
    await repo.approveChange(fx.claimsA, change1);
    const snap1 = await admin`SELECT * FROM history_snapshots WHERE workspace_id = ${fx.workspaceId} AND row_id = ${fx.milestoneAlpha} ORDER BY captured_at`;
    expect(snap1.length).toBe(1);
    expect((snap1[0] as Record<string, unknown>)["values"]).toMatchObject({ targetDate: "2026-11-15" });

    await new Promise((r) => setTimeout(r, 10));
    const change2 = randomUUID();
    await repo.saveChanges(fx.claimsA, [{ id: change2, type: "milestone_date", status: "pending", targetId: fx.milestoneAlpha, before: { targetDate: "2026-11-15" }, after: { targetDate: "2026-11-22" }, needsReview: true, sourceMeetingId: fx.meetingId }]);
    await new Promise((r) => setTimeout(r, 10));
    await repo.approveChange(fx.claimsB, change2);

    const audits = await repo.audit(fx.claimsA);
    expect(audits.filter((a) => a.changeId === change1)[0]?.before).toEqual({ targetDate: "2026-11-01" });
    expect(audits.filter((a) => a.changeId === change1)[0]?.after).toEqual({ targetDate: "2026-11-15" });
    expect(audits.filter((a) => a.changeId === change2)[0]?.before).toEqual({ targetDate: "2026-11-15" });

    // As-of before known coverage (before first approval) -> abstained/partial
    const before = await askV2Question({ repo, claims: fx.claimsA, question: "What was the go-live for Alpha as of 2026-09-15?" });
    expect(["abstained", "partial"]).toContain(before.kind);

    const current1 = await askV2Question({ repo, claims: fx.claimsA, question: "What is the go-live for Alpha?" });
    expect(current1.kind).toBe("answer");
    if (current1.kind === "answer") expect(current1.answer).toContain("2026-11-22");

    const hist = await askV2Question({ repo, claims: fx.claimsA, question: "What changed for Alpha between 2026-10-01 and 2030-01-01?" });
    expect(hist.kind === "answer" || hist.kind === "partial").toBe(true);
    if (hist.kind === "answer" || hist.kind === "partial") {
      expect(hist.answer).toContain("2026-11-01 became 2026-11-15");
      expect(hist.answer).toContain("2026-11-15 became 2026-11-22");
    }

    // Preserved current after historical read
    const current2 = await askV2Question({ repo, claims: fx.claimsA, question: "What is the go-live for Alpha?" });
    expect(current2.kind).toBe("answer");
    if (current2.kind === "answer") expect(current2.answer).toContain("2026-11-22");
    const milestone = await repo.milestone(fx.claimsA, fx.milestoneAlpha);
    expect(milestone?.targetDate).toBe("2026-11-22");
  });

  it("snapshot read scoped via withUser/RLS; another workspace cannot see snapshots", async () => {
    const fxA = await makeFx("snap-scope-a");
    const fxB = await makeFx("snap-scope-b");
    const c1 = randomUUID();
    await repo.saveChanges(fxA.claimsA, [{ id: c1, type: "milestone_date", status: "pending", targetId: fxA.milestoneAlpha, before: { targetDate: "2026-11-01" }, after: { targetDate: "2026-11-15" }, needsReview: true, sourceMeetingId: fxA.meetingId }]);
    await repo.approveChange(fxA.claimsA, c1);
    const snapsA = await repo.snapshots(fxA.claimsA);
    const snapsB = await repo.snapshots(fxB.claimsA);
    expect(snapsA.some((s) => s.rowId === fxA.milestoneAlpha)).toBe(true);
    expect(snapsB.some((s) => s.rowId === fxA.milestoneAlpha)).toBe(false);
    // B's ask for Alpha should see B's own Alpha (2026-11-01), not leak A's 2026-11-15
    const leak = await askV2Question({ repo, claims: fxB.claimsA, question: "What is the go-live for Alpha?" });
    expect(leak.kind).toBe("answer");
    if (leak.kind === "answer") {
      expect(leak.answer).toContain("2026-11-01");
      expect(leak.answer).not.toContain("2026-11-15");
    }
  });

  it("later audit changing different field does not become false provenance for targetDate", async () => {
    const fx = await makeFx("different-field");
    const c1 = randomUUID();
    await repo.saveChanges(fx.claimsA, [{ id: c1, type: "milestone_date", status: "pending", targetId: fx.milestoneAlpha, before: { targetDate: "2026-11-01" }, after: { targetDate: "2026-11-15" }, needsReview: true, sourceMeetingId: fx.meetingId }]);
    await repo.approveChange(fx.claimsA, c1);
    // Change a different field (task title) - should not affect milestone targetDate provenance
    const taskId = (await repo.tasks(fx.claimsA, { projectId: fx.projectAlpha }))[0]!.id;
    const c2 = randomUUID();
    await repo.saveChanges(fx.claimsA, [{ id: c2, type: "task_update", status: "pending", targetId: taskId, before: { title: "Backend API" }, after: { title: "Backend API v2" }, needsReview: true, sourceMeetingId: fx.meetingId }]);
    await repo.approveChange(fx.claimsA, c2);
    const asOf = await askV2Question({ repo, claims: fx.claimsA, question: "What was the go-live for Alpha as of 2030-01-01?" });
    expect(asOf.kind).toBe("answer");
    if (asOf.kind === "answer") {
      // Should still be 2026-11-15, not incorrectly using the task's audit
      expect(asOf.answer).toContain("2026-11-15");
      // Evidence should be the milestone change, not the task change
      expect(asOf.claims[0]!.evidence.some((e) => e.sourceId === c1)).toBe(true);
      expect(asOf.claims[0]!.evidence.some((e) => e.sourceId === c2)).toBe(false);
    }
  });

  it("two projects with different snapshot coverage retain separate identities", async () => {
    const fx = await makeFx("two-proj");
    const c1 = randomUUID();
    await repo.saveChanges(fx.claimsA, [{ id: c1, type: "milestone_date", status: "pending", targetId: fx.milestoneAlpha, before: { targetDate: "2026-11-01" }, after: { targetDate: "2026-11-15" }, needsReview: true, sourceMeetingId: fx.meetingId }]);
    await repo.approveChange(fx.claimsA, c1);
    // Beta has no history
    const res = await askV2Question({ repo, claims: fx.claimsA, question: "What changed for Alpha and Beta between 2026-10-01 and 2030-01-01?" });
    expect(res.kind === "answer" || res.kind === "partial").toBe(true);
    if (res.kind === "partial") {
      expect(res.missing.join(" ")).toMatch(/Beta/);
    }
    if (res.kind === "answer" || res.kind === "partial") {
      const ans = (res as { answer: string }).answer;
      expect(ans).toContain("Alpha");
      expect(ans).not.toMatch(/Beta.*2026-11-15.*Alpha/);
    }
  });

  it("second user sees newly approved current value without stale index (freshness)", async () => {
    const fx = await makeFx("freshness");
    const baseCurrent = await askV2Question({ repo, claims: fx.claimsB, question: "What is the go-live for Alpha?" });
    expect(JSON.stringify(baseCurrent)).toContain("2026-11-01");
    const c1 = randomUUID();
    await repo.saveChanges(fx.claimsA, [{ id: c1, type: "milestone_date", status: "pending", targetId: fx.milestoneAlpha, before: { targetDate: "2026-11-01" }, after: { targetDate: "2026-11-22" }, needsReview: true, sourceMeetingId: fx.meetingId }]);
    await repo.approveChange(fx.claimsA, c1);
    const after = await askV2Question({ repo, claims: fx.claimsB, question: "What is the go-live for Alpha?" });
    expect(after.kind).toBe("answer");
    if (after.kind === "answer") {
      expect(after.answer).toContain("2026-11-22");
      expect(after.answer).not.toContain("2026-11-01");
    }
    // Follow-up approver
    const hist = await askV2Question({ repo, claims: fx.claimsB, question: "What changed for Alpha between 2026-10-01 and 2030-01-01?" });
    expect(hist.kind === "answer" || hist.kind === "partial").toBe(true);
    const follow = await askV2Question({ repo, claims: fx.claimsB, question: "Who approved that change?", priorTurns: ["What changed for Alpha between 2026-10-01 and 2030-01-01?"] });
    expect(follow.kind).toBe("answer");
    if (follow.kind === "answer") {
      const lower = follow.answer.toLowerCase();
      expect(lower).toContain("approved by");
      // In Postgres without profiles seed, approver resolves to userId; with InMemory it would be name — accept either
      expect(lower.includes("maya") || lower.includes(fx.userA.toLowerCase())).toBe(true);
    }
    // Pending/rejected remain non-current
    const pendingId = randomUUID();
    await repo.saveChanges(fx.claimsA, [{ id: pendingId, type: "milestone_date", status: "pending", targetId: fx.milestoneAlpha, before: { targetDate: "2026-11-22" }, after: { targetDate: "2026-12-01" }, needsReview: true, sourceMeetingId: fx.meetingId }]);
    const afterPending = await askV2Question({ repo, claims: fx.claimsB, question: "What is the go-live for Alpha?" });
    if (afterPending.kind === "answer") {
      expect(afterPending.answer).toContain("2026-11-22");
      expect(afterPending.answer).not.toContain("2026-12-01");
    }
  });
});
