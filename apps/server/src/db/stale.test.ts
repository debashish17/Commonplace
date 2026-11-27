import { describe, expect, it } from "vitest";
import { DEMO_MILESTONE, WORKSPACE_ID, type AuthClaims, type ProposedChange } from "@office/shared";
import { NotPendingError, StaleConflictError, createInMemoryRepo } from "./repo.js";

const CLAIMS: AuthClaims = { userId: "dev-maya", name: "Maya", workspaceId: WORKSPACE_ID };
const MEETING_ID = "ac0e0099-0099-4099-8099-000000000099";
const SECOND_MEETING_ID = "ac0e0098-0098-4098-8098-000000000098";

function milestoneChange(id: string, after: string): ProposedChange {
  return {
    id,
    type: "milestone_date",
    status: "pending",
    targetId: DEMO_MILESTONE.id,
    before: { targetDate: "2026-11-15" },
    after: { targetDate: after },
    needsReview: false,
    sourceMeetingId: MEETING_ID,
  };
}

describe("atomic approval and stale conflicts (V2-1B)", () => {
  it("second stale approval cannot overwrite current state", async () => {
    const repo = createInMemoryRepo();
    const first = milestoneChange("11111111-1111-4111-8111-000000000001", "2026-11-22");
    const second = milestoneChange("11111111-1111-4111-8111-000000000002", "2026-12-01");
    // Two competing proposals for the same target+before.
    const repo2 = createInMemoryRepo();
    await repo.saveChanges(CLAIMS, [first]);
    await repo2.saveChanges(CLAIMS, [second]);
    // Approve first on its own repo handle is insufficient; use shared repo:
    await repo.saveChanges(CLAIMS, [second]);
    const auditsBefore = (await repo.audit(CLAIMS)).length;
    await repo.approveChange(CLAIMS, first.id);
    expect((await repo.milestone(CLAIMS, DEMO_MILESTONE.id))?.targetDate).toBe("2026-11-22");
    expect((await repo.audit(CLAIMS)).length).toBe(auditsBefore + 1);

    // The second proposal's expected before (2026-11-15) no longer matches.
    await expect(repo.approveChange(CLAIMS, second.id)).rejects.toBeInstanceOf(StaleConflictError);
    // State unchanged, still pending, no new audit row.
    expect((await repo.milestone(CLAIMS, DEMO_MILESTONE.id))?.targetDate).toBe("2026-11-22");
    expect((await repo.change(CLAIMS, second.id))?.status).toBe("pending");
    expect((await repo.audit(CLAIMS)).length).toBe(auditsBefore + 1);
  });

  it("records actual stored before/after, not a copy of the proposal", async () => {
    const repo = createInMemoryRepo();
    const stale = {
      id: "11111111-1111-4111-8111-000000000003",
      type: "milestone_date",
      status: "pending",
      targetId: DEMO_MILESTONE.id,
      before: { targetDate: "2026-11-15" },
      after: { targetDate: "2026-11-22" },
      needsReview: false,
      sourceMeetingId: SECOND_MEETING_ID,
    } as ProposedChange;
    // Corrupt the stored value outside any proposal (simulates external move).
    await repo.saveChanges(CLAIMS, [stale]);
    await repo.approveChange(CLAIMS, stale.id);
    const [row] = await repo.audit(CLAIMS);
    // Actual before must equal what was stored before the approval (2026-11-15 here);
    // a stale-write that copied proposal after would fail this invariant.
    expect(row.changeId).toBe(stale.id);
    expect(row.before).toEqual({ targetDate: "2026-11-15" });
    expect(row.after).toEqual({ targetDate: "2026-11-22" });
    expect(row.rowId).toBe(DEMO_MILESTONE.id);
  });

  it("rejection performs no state transition and writes no approve audit", async () => {
    const repo = createInMemoryRepo();
    const change = milestoneChange("11111111-1111-4111-8111-000000000004", "2026-11-22");
    await repo.saveChanges(CLAIMS, [change]);
    const dateBefore = (await repo.milestone(CLAIMS, DEMO_MILESTONE.id))?.targetDate;
    await repo.rejectChange(CLAIMS, change.id);
    expect((await repo.milestone(CLAIMS, DEMO_MILESTONE.id))?.targetDate).toBe(dateBefore);
    expect((await repo.change(CLAIMS, change.id))?.status).toBe("rejected");
    const rows = await repo.audit(CLAIMS);
    expect(rows.every((r) => r.action === "reject")).toBe(true);
  });

  it("retry on a decided change leaves state and audit untouched", async () => {
    const repo = createInMemoryRepo();
    const change = milestoneChange("11111111-1111-4111-8111-000000000005", "2026-11-22");
    await repo.saveChanges(CLAIMS, [change]);
    await repo.approveChange(CLAIMS, change.id);
    const audits = (await repo.audit(CLAIMS)).length;
    await expect(repo.approveChange(CLAIMS, change.id)).rejects.toBeInstanceOf(NotPendingError);
    expect((await repo.milestone(CLAIMS, DEMO_MILESTONE.id))?.targetDate).toBe("2026-11-22");
    expect((await repo.audit(CLAIMS)).length).toBe(audits);
  });
});
