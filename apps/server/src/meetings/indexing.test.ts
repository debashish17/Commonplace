import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  DEMO_MILESTONE,
  DEMO_PROJECT,
  WORKSPACE_ID,
  acmeSyncExpected,
  type AuthClaims,
  type ProposedChange,
} from "@office/shared";
import { ApprovalBlockedError, createInMemoryRepo } from "../db/repo.js";
import { InMemoryJobBackend } from "../indexing/jobs.js";
import { createInMemoryMemoryStore } from "../memory/store.js";

const CLAIMS: AuthClaims = { userId: "maya", name: "Maya", workspaceId: WORKSPACE_ID };

async function settled(jobs: InMemoryJobBackend) {
  // Repo enqueue calls are fire-and-forget; let them land before listing.
  await new Promise((resolve) => setTimeout(resolve, 0));
  return jobs.list(WORKSPACE_ID);
}

describe("Phase 3 indexing and approval guards (3A.3)", () => {
  it("enqueues the transcript as meeting evidence and approved changes as their record class; rejection enqueues nothing", async () => {
    const jobs = new InMemoryJobBackend();
    const repo = createInMemoryRepo({ jobs });
    const meeting = await repo.createMeeting(CLAIMS, {
      zoneId: "acme_room",
      transcript: "Maya: go-live moves to 22 November 2026.",
      summary: "Go-live moves.",
      decisions: [{ text: "Move go-live" }],
    });
    const changes = acmeSyncExpected(meeting.id);
    await repo.saveChanges(CLAIMS, changes);

    let listed = await settled(jobs);
    expect(listed.some((j) => j.sourceType === "meeting" && j.sourceId === meeting.id)).toBe(true);

    const milestoneChange = changes.find((c) => c.type === "milestone_date")!;
    await repo.approveChange(CLAIMS, milestoneChange.id);
    const milestone = await repo.milestone(CLAIMS, DEMO_MILESTONE.id);
    expect(milestone?.targetDate).toBe("2026-11-22");

    listed = await settled(jobs);
    expect(
      listed.some(
        (j) => j.sourceType === "milestone" && j.sourceId === DEMO_MILESTONE.id && j.revision >= 2,
      ),
    ).toBe(true);

    const beforeReject = listed.length;
    const reassign = changes.find((c) => c.type === "task_reassign")!;
    await repo.rejectChange(CLAIMS, reassign.id);
    listed = await settled(jobs);
    expect(listed).toHaveLength(beforeReject);

    // Rejection leaves current records unchanged.
    const tasks = await repo.tasks(CLAIMS);
    expect(tasks.find((t) => t.id === reassign.targetId)?.ownerId).toBe("maya");
    const audit = await repo.audit(CLAIMS);
    expect(audit.filter((row) => row.changeId === reassign.id).map((r) => r.action)).toEqual(["reject"]);
  });

  it("blocks approval of a conflicting proposal with no mutation or audit row", async () => {
    const jobs = new InMemoryJobBackend();
    const repo = createInMemoryRepo({ jobs });
    const meeting = await repo.createMeeting(CLAIMS, {
      zoneId: "acme_room",
      transcript: "Maya: Move go-live to 22 November 2026. Arjun: Move go-live to 29 November 2026.",
      summary: "Conflict.",
      decisions: [],
    });
    const conflicted: ProposedChange = {
      id: "00000000-0000-4000-8000-0000000000c1",
      type: "milestone_date",
      status: "pending",
      targetId: DEMO_MILESTONE.id,
      before: { targetDate: "2026-11-15" },
      after: { targetDate: "2026-11-22" },
      needsReview: true,
      sourceMeetingId: meeting.id,
      kind: "decision",
      unresolvedFields: ["conflict"],
      conflictsWith: ["00000000-0000-4000-8000-0000000000c2"],
    };
    const otherSide: ProposedChange = {
      ...conflicted,
      id: "00000000-0000-4000-8000-0000000000c2",
      after: { targetDate: "2026-11-29" },
      conflictsWith: [conflicted.id],
    };
    await repo.saveChanges(CLAIMS, [conflicted, otherSide]);

    await expect(repo.approveChange(CLAIMS, conflicted.id)).rejects.toBeInstanceOf(ApprovalBlockedError);
    const milestone = await repo.milestone(CLAIMS, DEMO_MILESTONE.id);
    expect(milestone?.targetDate).toBe("2026-11-15");
    expect((await repo.audit(CLAIMS)).filter((row) => row.changeId === conflicted.id)).toEqual([]);
    expect((await repo.change(CLAIMS, conflicted.id))?.status).toBe("pending");

    // Rejecting one side resolves the conflict; the other can then apply.
    await repo.rejectChange(CLAIMS, otherSide.id);
    await repo.approveChange(CLAIMS, conflicted.id);
    expect((await repo.milestone(CLAIMS, DEMO_MILESTONE.id))?.targetDate).toBe("2026-11-22");
  });

  it("returns the original meeting for a replayed client request id", async () => {
    const repo = createInMemoryRepo();
    const input = {
      zoneId: "acme_room",
      transcript: "Maya: hello",
      summary: "Hello.",
      decisions: [],
      clientRequestId: "attempt-123",
    };
    const first = await repo.createMeeting(CLAIMS, input);
    const replay = await repo.createMeeting(CLAIMS, input);
    expect(replay.id).toBe(first.id);
    expect(await repo.meetings(CLAIMS)).toHaveLength(1);

    const independent = await repo.createMeeting(CLAIMS, { ...input, clientRequestId: "attempt-124" });
    expect(independent.id).not.toBe(first.id);
    expect(await repo.meetings(CLAIMS)).toHaveLength(2);
  });

  it("single-winner atomic save: a concurrent loser saves no proposals and the winner's ids survive", async () => {
    const repo = createInMemoryRepo();
    if (repo.saveMeetingWithChanges === undefined) throw new Error("repo must implement atomic save");
    const baseInput = {
      zoneId: "acme_room",
      transcript: "Maya: go-live moves",
      summary: "Moves.",
      decisions: [],
      clientRequestId: "atomic-1",
    };
    const winnerChanges = acmeSyncExpected("00000000-0000-4000-8000-0000000000d1");
    const loserChanges = acmeSyncExpected("00000000-0000-4000-8000-0000000000d2").map((c) => ({
      ...c,
      id: randomUUID(),
      sourceMeetingId: "00000000-0000-4000-8000-0000000000d2",
    }));

    const [first, second] = await Promise.all([
      repo.saveMeetingWithChanges(
        CLAIMS,
        { ...baseInput, id: "00000000-0000-4000-8000-0000000000d1" },
        winnerChanges,
      ),
      repo.saveMeetingWithChanges(
        CLAIMS,
        { ...baseInput, id: "00000000-0000-4000-8000-0000000000d2" },
        loserChanges,
      ),
    ]);
    const created = [first, second].filter((r) => r.created);
    expect(created).toHaveLength(1);
    expect(first.meeting.id).toBe(second.meeting.id);

    const winnerId = created[0].meeting.id;
    const saved = await repo.changes(CLAIMS, { meetingId: winnerId });
    expect(saved).toHaveLength(4);
    expect(new Set(saved.map((c) => c.id))).toEqual(new Set(winnerChanges.map((c) => c.id)));
    expect(saved.some((c) => loserChanges.some((l) => l.id === c.id))).toBe(false);
    expect(saved.every((c) => c.sourceMeetingId === winnerId)).toBe(true);
    expect(await repo.meetings(CLAIMS)).toHaveLength(1);
  });

  it("persists validated meeting links with the atomic save: duplicates/unknown/unresolved collapse, replay adds none, the sink mirrors them", async () => {
    const sink = createInMemoryMemoryStore();
    const repo = createInMemoryRepo({ linkSink: sink });
    if (repo.saveMeetingWithChanges === undefined || repo.linksForMeeting === undefined) {
      throw new Error("repo must implement atomic save with links");
    }
    const meetingId = randomUUID();
    const valid = {
      workspaceId: WORKSPACE_ID,
      meetingId,
      entityKind: "project" as const,
      entityId: DEMO_PROJECT.id,
      confidence: "explicit" as const,
      source: "validated-context" as const,
    };
    const input = {
      id: meetingId,
      zoneId: "project_room",
      transcript: "Maya: blocked",
      summary: "Blocked.",
      decisions: [],
      clientRequestId: "links-repo-1",
      entityLinks: [
        valid,
        valid,
        { ...valid, entityId: randomUUID() },
        { ...valid, entityId: DEMO_PROJECT.id, confidence: "unresolved" as const },
      ],
    };
    const first = await repo.saveMeetingWithChanges(CLAIMS, input, []);
    expect(first.created).toBe(true);
    expect(await repo.linksForMeeting(CLAIMS, meetingId)).toEqual([valid]);
    expect(await sink.linksForMeeting(CLAIMS, meetingId)).toEqual([valid]);

    const replay = await repo.saveMeetingWithChanges(CLAIMS, input, []);
    expect(replay.created).toBe(false);
    expect(await repo.linksForMeeting(CLAIMS, meetingId)).toHaveLength(1);
    expect(await sink.linksForMeeting(CLAIMS, meetingId)).toHaveLength(1);
  });

  it("concurrent same-key saves link only the winner's meeting", async () => {
    const repo = createInMemoryRepo();
    if (repo.saveMeetingWithChanges === undefined || repo.linksForMeeting === undefined) {
      throw new Error("repo must implement atomic save with links");
    }
    const winnerId = randomUUID();
    const loserId = randomUUID();
    const linkFor = (meetingId: string) => [
      {
        workspaceId: WORKSPACE_ID,
        meetingId,
        entityKind: "project" as const,
        entityId: DEMO_PROJECT.id,
        confidence: "explicit" as const,
        source: "validated-context" as const,
      },
    ];
    const [a, b] = await Promise.all([
      repo.saveMeetingWithChanges(
        CLAIMS,
        {
          id: winnerId,
          zoneId: "project_room",
          transcript: "Maya: blocked",
          summary: "Blocked.",
          decisions: [],
          clientRequestId: "links-concurrent-1",
          entityLinks: linkFor(winnerId),
        },
        [],
      ),
      repo.saveMeetingWithChanges(
        CLAIMS,
        {
          id: loserId,
          zoneId: "project_room",
          transcript: "Maya: blocked",
          summary: "Blocked.",
          decisions: [],
          clientRequestId: "links-concurrent-1",
          entityLinks: linkFor(loserId),
        },
        [],
      ),
    ]);
    const created = [a, b].filter((r) => r.created);
    expect(created).toHaveLength(1);
    const winner = created[0].meeting.id;
    const loser = winner === winnerId ? loserId : winnerId;
    expect(await repo.linksForMeeting(CLAIMS, winner)).toHaveLength(1);
    expect(await repo.linksForMeeting(CLAIMS, loser)).toEqual([]);
  });
});
