import { describe, expect, it } from "vitest";
import { ExtractionResult } from "@office/shared";
import { mapExtractionToChanges } from "./map.js";
import { demoSnapshot } from "./testSnapshot.js";

const MEETING_ID = "00000000-0000-4000-8000-000000000000";

function map(extraction: unknown) {
  return mapExtractionToChanges(ExtractionResult.parse(extraction), demoSnapshot(), {
    zoneId: "acme_room",
    meetingId: MEETING_ID,
  });
}

describe("cross-type duplicate task/commitment (live-results follow-up)", () => {
  it("keeps the commitment when its evidence states a commitment to the account, merging evidence", () => {
    const changes = map({
      summary: "Questionnaire commitment.",
      decisions: [],
      tasks: [{
        title: "Send the security questionnaire to Acme Corp",
        ownerName: "Maya",
        action: "create",
        kind: "decision",
        evidence: [{ quote: "Send it when legal approves.", speaker: "Arjun" }],
      }],
      commitments: [{
        text: "Send the security questionnaire to Acme Corp",
        accountName: "Acme Corp",
        kind: "commitment",
        evidence: [{ quote: "I commit to Acme Corp to send the security questionnaire", speaker: "Maya" }],
      }],
      milestoneChanges: [],
    });
    expect(changes.map((c) => c.type)).toEqual(["commitment_create"]);
    expect(changes[0].evidence).toHaveLength(2);
    expect(changes[0].evidence?.map((s) => s.quote)).toContain("I commit to Acme Corp to send the security questionnaire");
  });

  it("keeps the task when the commitment evidence states no commitment to the account", () => {
    const changes = map({
      summary: "Webhook fix owned.",
      decisions: [],
      tasks: [{
        title: "Fix the webhook signature validation",
        ownerName: "Arjun",
        dueDate: "2026-11-25",
        action: "create",
        kind: "decision",
        evidence: [{ quote: "I'll fix the webhook signature validation by 2026-11-25.", speaker: "Arjun" }],
      }],
      commitments: [{
        text: "Fix the webhook signature validation by 2026-11-25",
        accountName: "Acme Corp",
        dueDate: "2026-11-25",
        kind: "commitment",
        evidence: [{ quote: "fix the webhook signature validation by 2026-11-25", speaker: "Arjun" }],
      }],
      milestoneChanges: [],
    });
    expect(changes.map((c) => c.type)).toEqual(["task_create"]);
    expect(changes[0].evidence).toHaveLength(2);
  });

  it("leaves genuinely distinct task and commitment actions alone", () => {
    const changes = map({
      summary: "Two distinct actions.",
      decisions: [],
      tasks: [{
        title: "Send the updated contract to Acme Corp",
        ownerName: "Maya",
        dueDate: "2026-11-28",
        action: "create",
        kind: "decision",
        evidence: [{ quote: "I'll send the updated contract to Acme Corp by 2026-11-28.", speaker: "Maya" }],
      }],
      commitments: [{
        text: "Provide weekly SLA reports to Acme Corp",
        accountName: "Acme Corp",
        kind: "commitment",
        evidence: [{ quote: "I commit to Acme Corp to provide weekly SLA reports", speaker: "Maya" }],
      }],
      milestoneChanges: [],
    });
    expect(changes.map((c) => c.type).sort()).toEqual(["commitment_create", "task_create"]);
  });
});
