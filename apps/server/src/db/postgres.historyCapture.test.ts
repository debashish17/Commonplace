/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from "node:crypto";
import type { AuthClaims } from "@office/shared";
import postgres, { type Sql } from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { askV2Question } from "../ask/v2/pipeline.js";
import { resetContexts } from "../ask/v2/context.js";
import { localSupabase } from "./local.js";
import { createPostgresRepo, PostgresRepo } from "./postgres.js";

vi.setConfig({ testTimeout: 30_000 });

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
  console.warn("[postgres-history-capture] real database tests skipped: no reachable configured database");
}

describe.runIf(DATABASE_URL === null)("Postgres history capture (skipped)", () => {
  it("needs reachable Postgres", () => {
    console.warn("[postgres-history-capture] skipping: DATABASE_URL not reachable");
  });
});

describe.runIf(DATABASE_URL !== null)("Postgres history capture — real Ask baseline and isolation", () => {
  let repo: PostgresRepo;
  let admin: Sql;
  const workspaces: string[] = [];

  interface Fx {
    workspaceId: string;
    userA: string;
    userB: string;
    claimsA: AuthClaims;
    claimsB: AuthClaims;
    projectId: string;
    milestoneId: string;
    meetingId: string;
  }

  async function makeFx(tag: string): Promise<Fx> {
    const workspaceId = `histcap-${tag}-${randomUUID()}`;
    const userA = randomUUID();
    const userB = randomUUID();
    const accountId = randomUUID();
    const projectId = randomUUID();
    const milestoneId = randomUUID();
    const meetingId = randomUUID();
    await admin`INSERT INTO workspaces (id, name) VALUES (${workspaceId}, ${tag})`;
    workspaces.push(workspaceId);
    await admin`INSERT INTO memberships (workspace_id, user_id, role) VALUES (${workspaceId}, ${userA}, 'member'), (${workspaceId}, ${userB}, 'member')`;
    await admin`INSERT INTO accounts (id, workspace_id, name, deal_stage, owner_id) VALUES (${accountId}, ${workspaceId}, 'Acme', 'Negotiation', ${userA})`;
    await admin`INSERT INTO projects (id, workspace_id, account_id, name, owner_id) VALUES (${projectId}, ${workspaceId}, ${accountId}, 'Widgets', ${userA})`;
    await admin`INSERT INTO milestones (id, workspace_id, project_id, name, target_date, status) VALUES (${milestoneId}, ${workspaceId}, ${projectId}, 'Go-live', '2026-11-01', 'upcoming')`;
    await admin`INSERT INTO meetings (id, workspace_id, zone_id, started_at, transcript, summary, decisions) VALUES (${meetingId}, ${workspaceId}, 'room', ${Date.now()}, 'synthetic', 'Widgets Go-live', '[]')`;
    return {
      workspaceId, userA, userB,
      claimsA: { userId: userA, name: "Maya", workspaceId },
      claimsB: { userId: userB, name: "Arjun", workspaceId },
      projectId, milestoneId, meetingId,
    };
  }

  beforeAll(() => {
    repo = createPostgresRepo(DATABASE_URL as string);
    admin = postgres(DATABASE_URL as string, { max: 1 });
  });

  afterEach(async () => {
    vi.useRealTimers();
    if (workspaces.length > 0) {
      await admin`DELETE FROM workspaces WHERE id = ANY(${workspaces})`;
      workspaces.length = 0;
    }
    resetContexts();
  });

  afterAll(async () => {
    await repo.close();
    await admin.end();
  });

  it("Ask captures initial milestone via normal flow; as-of after capture returns original, before remains unknown, after approval both times correct", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-10-01T10:00:00Z"));
    const fx = await makeFx("ask-capture");

    // No snapshot before capture
    expect((await repo.snapshots(fx.claimsA)).length).toBe(0);

    // Normal Ask entry should capture
    const ask1 = await askV2Question({ repo, claims: fx.claimsA, question: "What is the go-live for Widgets?" });
    expect(ask1.kind).toBe("answer");
    if (ask1.kind === "answer") expect(ask1.answer).toContain("2026-11-01");

    const snaps0 = await repo.snapshots(fx.claimsA);
    expect(snaps0.length).toBe(1);
    expect(snaps0[0]!.values).toMatchObject({ targetDate: "2026-11-01" });
    expect(snaps0[0]!.revision).toBe(1);
    // Before capture remains unknown
    resetContexts();
    const before = await askV2Question({ repo, claims: fx.claimsA, question: "What was the go-live for Widgets as of 2026-09-15?", asOf: "2026-09-15" });
    expect(before.kind === "partial" || before.kind === "abstained").toBe(true);

    // After capture, before approval
    resetContexts();
    const afterCapture = await askV2Question({ repo, claims: fx.claimsA, question: "What was the go-live for Widgets as of 2026-10-02?", asOf: "2026-10-02" });
    expect(afterCapture.kind).toBe("answer");
    if (afterCapture.kind === "answer") expect(afterCapture.answer).toContain("2026-11-01");

    // Approve update at 2026-10-05
    vi.setSystemTime(Date.parse("2026-10-05T12:00:00Z"));
    const changeId = randomUUID();
    await repo.saveChanges(fx.claimsA, [{ id: changeId, type: "milestone_date", status: "pending", targetId: fx.milestoneId, before: { targetDate: "2026-11-01" }, after: { targetDate: "2026-11-22" }, needsReview: true, sourceMeetingId: fx.meetingId } as any]);
    await repo.approveChange(fx.claimsA, changeId);

    const snaps1 = await repo.snapshots(fx.claimsA);
    expect(snaps1.length).toBe(2);
    // Ordered by captured_at; first is baseline, second is approval
    const sorted = [...snaps1].sort((a, b) => a.ts - b.ts);
    expect(sorted[0]!.values).toMatchObject({ targetDate: "2026-11-01" });
    expect(sorted[1]!.values).toMatchObject({ targetDate: "2026-11-22" });
    expect(sorted[1]!.revision).toBe(2);
    expect(sorted[1]!.ts).toBeGreaterThan(sorted[0]!.ts);

    resetContexts();
    const stillOriginal = await askV2Question({ repo, claims: fx.claimsA, question: "What was the go-live for Widgets as of 2026-10-02?", asOf: "2026-10-02" });
    expect(stillOriginal.kind).toBe("answer");
    if (stillOriginal.kind === "answer") expect(stillOriginal.answer).toContain("2026-11-01");

    resetContexts();
    const newValue = await askV2Question({ repo, claims: fx.claimsA, question: "What was the go-live for Widgets as of 2026-10-06?", asOf: "2026-10-06" });
    expect(newValue.kind).toBe("answer");
    if (newValue.kind === "answer") expect(newValue.answer).toContain("2026-11-22");

    // Before capture still unknown after approval
    resetContexts();
    const stillUnknown = await askV2Question({ repo, claims: fx.claimsA, question: "What was the go-live for Widgets as of 2026-09-15?", asOf: "2026-09-15" });
    expect(stillUnknown.kind === "partial" || stillUnknown.kind === "abstained").toBe(true);

    // Audit provenance: first change only
    const audits = await repo.audit(fx.claimsA);
    const approved = audits.filter(a => a.changeId === changeId);
    expect(approved.length).toBe(1);
    expect(approved[0]!.after).toEqual({ targetDate: "2026-11-22" });

    vi.useRealTimers();
  });

  it("repeated captures are idempotent; second returns 0", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-10-01T10:00:00Z"));
    const fx = await makeFx("repeat-cap");
    const n1 = await repo.captureInitialMilestones(fx.claimsA);
    expect(n1).toBe(1);
    // Second via direct helper
    const n2 = await repo.captureInitialMilestones(fx.claimsA);
    expect(n2).toBe(0);
    // Third via Ask (idempotent)
    await askV2Question({ repo, claims: fx.claimsA, question: "What is the go-live for Widgets?" });
    const snaps = await repo.snapshots(fx.claimsA);
    expect(snaps.length).toBe(1);
    vi.useRealTimers();
  });

  it("simultaneous captures create exactly one initial snapshot", async () => {
    vi.useRealTimers();
    const fx = await makeFx("simul-cap");
    const before = await repo.snapshots(fx.claimsA);
    expect(before.length).toBe(0);
    const [a, b] = await Promise.all([
      repo.captureInitialMilestones(fx.claimsA),
      repo.captureInitialMilestones(fx.claimsA),
    ]);
    expect(a + b).toBe(1);
    const snaps = await repo.snapshots(fx.claimsA);
    expect(snaps.length).toBe(1);
    expect(snaps[0]!.values).toMatchObject({ targetDate: "2026-11-01" });
    // Extra parallel burst
    const many = await Promise.all(Array.from({ length: 5 }, () => repo.captureInitialMilestones(fx.claimsA)));
    expect(many.reduce((s, v) => s + v, 0)).toBe(0);
    expect((await repo.snapshots(fx.claimsA)).length).toBe(1);
  });

  it("capture vs approval cannot assign stale/new values to wrong revisions/times", async () => {
    // Use real timers for true concurrency; milestone starts at 2026-11-01
    const fx = await makeFx("cap-vs-approve");
    const changeId = randomUUID();
    await repo.saveChanges(fx.claimsA, [{ id: changeId, type: "milestone_date", status: "pending", targetId: fx.milestoneId, before: { targetDate: "2026-11-01" }, after: { targetDate: "2026-11-22" }, needsReview: true, sourceMeetingId: fx.meetingId } as any]);

    // Run capture and approval concurrently; both lock the milestone row
    const [capCount] = await Promise.all([
      repo.captureInitialMilestones(fx.claimsA),
      repo.approveChange(fx.claimsA, changeId),
    ]);

    const snaps = (await admin`SELECT workspace_id, row_id, revision, values, captured_at FROM history_snapshots WHERE workspace_id = ${fx.workspaceId} AND row_id = ${fx.milestoneId} ORDER BY captured_at, revision` as any[]);
    // At most 2 snapshots, at least 1; never duplicate baseline
    expect(snaps.length).toBeGreaterThanOrEqual(1);
    expect(snaps.length).toBeLessThanOrEqual(2);
    // Values must be correctly paired with revisions, never swapped
    for (const s of snaps) {
      const td = (s.values as any).targetDate;
      const rev = Number(s.revision);
      if (td === "2026-11-01") expect(rev).toBe(1);
      if (td === "2026-11-22") expect(rev).toBe(2);
      expect(["2026-11-01", "2026-11-22"]).toContain(td);
    }
    // No snapshot assigns new value at old revision
    const hasStaleNew = snaps.some(s => (s.values as any).targetDate === "2026-11-22" && Number(s.revision) === 1);
    const hasStaleOld = snaps.some(s => (s.values as any).targetDate === "2026-11-01" && Number(s.revision) === 2);
    expect(hasStaleNew).toBe(false);
    expect(hasStaleOld).toBe(false);
    // If both exist, baseline must be earlier than approval
    if (snaps.length === 2) {
      expect(Number(snaps[0]!.captured_at)).toBeLessThan(Number(snaps[1]!.captured_at));
      expect((snaps[0]!.values as any).targetDate).toBe("2026-11-01");
      expect((snaps[1]!.values as any).targetDate).toBe("2026-11-22");
    }
    // Current value must be the approved one, irrespective of capture order
    expect((await repo.milestone(fx.claimsA, fx.milestoneId))?.targetDate).toBe("2026-11-22");
    // As-of after both still returns new value; before first snapshot remains unknown if baseline missing we still don't invent old
    void capCount;
  });

  it("other workspace cannot see or affect snapshots (isolated workspace/record IDs)", async () => {
    const fxA = await makeFx("other-denial-a");
    const fxB = await makeFx("other-denial-b");
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-10-01T10:00:00Z"));
    await repo.captureInitialMilestones(fxA.claimsA);
    // B's snapshots empty for A's row
    const snapsA = await repo.snapshots(fxA.claimsA);
    const snapsB = await repo.snapshots(fxB.claimsA);
    expect(snapsA.some(s => s.rowId === fxA.milestoneId)).toBe(true);
    expect(snapsB.some(s => s.rowId === fxA.milestoneId)).toBe(false);
    // B capturing does not create snapshot in A
    await repo.captureInitialMilestones(fxB.claimsA);
    expect((await repo.snapshots(fxA.claimsA)).length).toBe(1);
    expect((await repo.snapshots(fxB.claimsA)).length).toBe(1);
    // Ask isolation: B asking for Widgets sees its own 2026-11-01, not A's approved 2026-11-22 even after A approves
    const changeId = randomUUID();
    await repo.saveChanges(fxA.claimsA, [{ id: changeId, type: "milestone_date", status: "pending", targetId: fxA.milestoneId, before: { targetDate: "2026-11-01" }, after: { targetDate: "2026-11-22" }, needsReview: true, sourceMeetingId: fxA.meetingId } as any]);
    await repo.approveChange(fxA.claimsA, changeId);
    vi.useRealTimers();
    resetContexts();
    const leak = await askV2Question({ repo, claims: fxB.claimsA, question: "What is the go-live for Widgets?" });
    expect(leak.kind).toBe("answer");
    if (leak.kind === "answer") {
      expect(leak.answer).toContain("2026-11-01");
      expect(leak.answer).not.toContain("2026-11-22");
    }
  });

  it("does not use synthetic snapshot inserts as acceptance: Ask path is the proof", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-10-02T09:00:00Z"));
    const fx = await makeFx("no-synthetic");
    // Prove capture happened through askV2Question, not via direct INSERT
    const beforeSnaps = await admin`SELECT count(*)::int as c FROM history_snapshots WHERE workspace_id = ${fx.workspaceId}` as any[];
    expect(Number((beforeSnaps[0] as any).c)).toBe(0);
    await askV2Question({ repo, claims: fx.claimsA, question: "What is the go-live for Widgets?" });
    const after = await admin`SELECT count(*)::int as c FROM history_snapshots WHERE workspace_id = ${fx.workspaceId}` as any[];
    expect(Number((after[0] as any).c)).toBeGreaterThanOrEqual(1);
    vi.useRealTimers();
  });
});
