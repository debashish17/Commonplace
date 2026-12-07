import { afterEach, describe, expect, it, vi } from "vitest";
import { createInMemoryRepo } from "./repo.js";
import { WORKSPACE_ID } from "@office/shared";
import { askV2Question } from "../ask/v2/pipeline.js";
import { resetContexts } from "../ask/v2/context.js";

const CLAIMS = { userId: "alice", name: "Alice", workspaceId: WORKSPACE_ID };
afterEach(() => vi.useRealTimers());

describe("initial milestone capture (V2-1B)", () => {
  it("captures current state and answers as-of after capture, before and after approval", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-10-01T10:00:00Z"));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const repo = createInMemoryRepo() as any;
    const projects = await repo.projects(CLAIMS);
    const proj = projects[0]!;
    const milestones = await repo.milestones(CLAIMS, proj.id);
    const mile = milestones[0]!;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const anyRepo: any = repo;
    anyRepo.milestonesById.get(mile.id).targetDate = "2026-11-01";
    anyRepo.revisions.set(mile.id, 1);
    // Initially no snapshot, as-of before capture should be unknown (capture not yet done)
    // Capture initial state at 2026-10-01
    await askV2Question({ repo, claims: CLAIMS, question: `What is the go-live for ${proj.name}?` });
    expect((await repo.snapshots(CLAIMS)).length).toBeGreaterThanOrEqual(1);
    // Idempotent second capture
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const captured2 = await (repo as any).captureInitialMilestones(CLAIMS);
    expect(captured2).toBe(0);

    // Now as-of after capture should return original, before capture remains unknown
    resetContexts();
    const beforeCaptureRes = await askV2Question({ repo, claims: CLAIMS, question: `What is the go-live for ${proj.name} as of 2026-09-15?`, asOf: "2026-09-15" });
    expect(beforeCaptureRes.kind === "partial" || beforeCaptureRes.kind === "abstained").toBe(true);

    resetContexts();
    const res1 = await askV2Question({ repo, claims: CLAIMS, question: `What is the go-live for ${proj.name} as of 2026-10-02?`, asOf: "2026-10-02" });
    expect(res1.kind).toBe("answer");
    if (res1.kind === "answer") expect(res1.answer).toContain("2026-11-01");

    // Approve an update at 2026-10-05
    vi.setSystemTime(Date.parse("2026-10-05T12:00:00Z"));
    const changeId = "00000000-0000-4000-a000-000000000001";
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await repo.saveChanges(CLAIMS, [{ id: changeId, type: "milestone_date", status: "pending", targetId: mile.id, before: { targetDate: "2026-11-01" }, after: { targetDate: "2026-11-22" }, needsReview: true, sourceMeetingId: null } as any]);
    await repo.approveChange(CLAIMS, changeId);

    resetContexts();
    const res2 = await askV2Question({ repo, claims: CLAIMS, question: `What is the go-live for ${proj.name} as of 2026-10-02?`, asOf: "2026-10-02" });
    expect(res2.kind).toBe("answer");
    if (res2.kind === "answer") expect(res2.answer).toContain("2026-11-01");
    resetContexts();
    const res3 = await askV2Question({ repo, claims: CLAIMS, question: `What is the go-live for ${proj.name} as of 2026-10-06?`, asOf: "2026-10-06" });
    expect(res3.kind).toBe("answer");
    if (res3.kind === "answer") expect(res3.answer).toContain("2026-11-22");
    vi.useRealTimers();
  });

  it("other workspace cannot see snapshot", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const repo = createInMemoryRepo() as any;
    const otherClaims = { userId: "bob", name: "Bob", workspaceId: "other-ws" };
    // This will throw or return 0 because not a member, but should not leak
    let captured = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    try { captured = await (repo as any).captureInitialMilestones(otherClaims); } catch {
      // expected isolation
    }
    expect(captured).toBe(0);
  });
});
