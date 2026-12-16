import { randomUUID } from "node:crypto";
import { DEMO_MILESTONE, WORKSPACE_ID } from "@office/shared";
import { expect, it } from "vitest";
import { askV2Question } from "../ask/v2/pipeline.js";
import { InMemoryRepo } from "../db/repo.js";
import { createInMemoryMemoryStore } from "../memory/store.js";
import { processMeeting } from "./pipeline.js";
import { demoSnapshot } from "./testSnapshot.js";

// Reconstructed from the saved transcript and proposal cards in phase3b-validation/live-result.json.
const transcript = "Arjun: confirmed\nMaya: I suggest we move the Acme go live to December 5th 2026\nArjun: the Acme go live moves to December 12th 2026";
const zoneId = "project_room";

async function replay(snapshot = demoSnapshot()) {
  const meetingId = randomUUID();
  const milestoneChanges = [
    { kind: "suggestion", newTargetDate: "2026-12-05", speaker: "Maya", quote: "I suggest we move the Acme go live to December 5th 2026" },
    { kind: "decision", newTargetDate: "2026-12-12", speaker: "Arjun", quote: "the Acme go live moves to December 12th 2026" },
  ].map(({ kind, newTargetDate, speaker, quote }) => ({
    projectName: "Acme Payments Integration", milestoneName: "Acme go live",
    kind, newTargetDate, evidence: [{ speaker, quote }],
  }));
  const { changes, extraction } = await processMeeting({
    meetingId, snapshot, transcript, context: { zoneId },
    llm: {
      extractMeeting: async () => ({
        summary: "Two dates proposed for Acme.", decisions: [], tasks: [], commitments: [], milestoneChanges,
      }),
      answer: async () => ({ answer: "", sourceIds: [] }),
    },
  });
  expect(changes).toHaveLength(2);
  return { meetingId, changes, extraction };
}

it("keeps competing spoken dates blocked until rejection, then cites the approved date for Arjun", async () => {
  const { meetingId, changes, extraction } = await replay();
  const repo = new InMemoryRepo();
  const maya = { userId: "maya", name: "Maya", workspaceId: WORKSPACE_ID };
  const arjun = { userId: "arjun", name: "Arjun", workspaceId: WORKSPACE_ID };
  expect(changes.map(c => c.targetId)).toEqual([DEMO_MILESTONE.id, DEMO_MILESTONE.id]);
  await repo.saveMeetingWithChanges(maya, {
    id: meetingId, zoneId, transcript, summary: extraction.summary, decisions: extraction.decisions,
  }, changes);
  const suggestion = changes.find(c => c.kind === "suggestion")!;
  const decision = changes.find(c => c.kind === "decision")!;
  await expect(repo.approveChange(maya, decision.id)).rejects.toThrow();
  await repo.rejectChange(maya, suggestion.id);
  expect((await repo.milestones(arjun, DEMO_MILESTONE.projectId))[0]?.targetDate).toBe("2026-11-15");
  await repo.approveChange(maya, decision.id);
  expect((await repo.milestones(arjun, DEMO_MILESTONE.projectId))[0]?.targetDate).toBe("2026-12-12");
  const result = await askV2Question({
    repo, claims: arjun, store: createInMemoryMemoryStore(),
    question: "What's the status of the Acme integration?",
  });
  if (result.kind !== "answer") throw new Error(result.kind);
  const date = result.claims.find(c => c.text.includes("2026-12-12"));
  expect(date?.evidence.some(e => e.sourceId === DEMO_MILESTONE.id)).toBe(true);
});

it("leaves indistinguishable spoken milestone names unresolved", async () => {
  const snapshot = demoSnapshot();
  snapshot.milestones.push({ ...DEMO_MILESTONE, id: randomUUID(), name: "Go live" });
  const { changes } = await replay(snapshot);
  expect(changes.map(c => c.targetId)).toEqual([null, null]);
});
