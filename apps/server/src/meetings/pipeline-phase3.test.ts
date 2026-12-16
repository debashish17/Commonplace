import { describe, expect, it } from "vitest";
import { approvalBlockers, spanMatchesTranscript, type ProposedChange } from "@office/shared";
import type { LlmClient, MeetingContext } from "../llm/types.js";
import { processMeeting } from "./pipeline.js";
import { demoSnapshot } from "./testSnapshot.js";

const CONTEXT: MeetingContext = { zoneId: "acme_room" };
const MEETING_ID = "00000000-0000-4000-8000-000000000000";

type ScriptedStep = { value: unknown } | { throw: string };

class ScriptedLlm implements LlmClient {
  calls = 0;

  constructor(private readonly steps: ScriptedStep[]) {}

  async extractMeeting(): Promise<unknown> {
    const step = this.steps[Math.min(this.calls, this.steps.length - 1)];
    this.calls += 1;
    if ("throw" in step) {
      throw new Error(step.throw);
    }
    return step.value;
  }

  async answer(): Promise<unknown> {
    return { answer: "", sourceIds: [] };
  }
}

const TRANSCRIPT = [
  "Arjun: We could add a customer status page next quarter.",
  "Maya: Not deciding today — park it as an idea.",
  "Arjun: I'll write up the status page idea by 2026-12-05.",
  "Maya: Someone should check the invoice totals for Acme Corp.",
].join("\n");

function suggestionExtraction() {
  return {
    summary: "Status page idea parked; invoice check noted.",
    decisions: [],
    tasks: [
      {
        title: "Write up the status page idea",
        ownerName: "Arjun",
        dueDate: "2026-12-05",
        action: "create",
        kind: "suggestion",
        evidence: [{ quote: "I'll write up the status page idea by 2026-12-05." }],
      },
      {
        title: "Check the invoice totals for Acme Corp",
        action: "create",
        kind: "decision",
        evidence: [{ quote: "Someone should check the invoice totals for Acme Corp." }],
        unresolvedFields: ["owner", "date"],
      },
    ],
    commitments: [],
    milestoneChanges: [],
  };
}

describe("processMeeting Phase 3 grounding", () => {
  it("grounds quotes to exact offsets and keeps suggestions distinct from decisions", async () => {
    const llm = new ScriptedLlm([{ value: suggestionExtraction() }]);
    const result = await processMeeting({
      llm,
      transcript: TRANSCRIPT,
      context: CONTEXT,
      snapshot: demoSnapshot(),
      meetingId: MEETING_ID,
    });
    expect(result.fallback).toBe(false);
    expect(llm.calls).toBe(1);
    expect(result.extraction.decisions).toEqual([]);

    const suggestion = result.changes.find((c) => c.after["title"] === "Write up the status page idea");
    expect(suggestion?.kind).toBe("suggestion");
    expect(suggestion?.needsReview).toBe(true);
    expect(suggestion?.evidence).toHaveLength(1);
    expect(spanMatchesTranscript(TRANSCRIPT, suggestion!.evidence![0])).toBe(true);
    expect(suggestion?.evidence?.[0].speaker).toBe("Arjun");

    const unknownOwner = result.changes.find((c) => c.after["title"] === "Check the invoice totals for Acme Corp");
    expect(unknownOwner?.after["ownerId"]).toBeNull();
    expect(unknownOwner?.unresolvedFields).toContain("owner");
    expect(unknownOwner?.needsReview).toBe(true);
  });

  it("retries once when a quote is invented, then drops only the unsupported item", async () => {
    const bad = suggestionExtraction();
    bad.tasks[0] = {
      ...bad.tasks[0],
      evidence: [{ quote: "I'll definitely launch the status page on Friday." }],
    };
    const llm = new ScriptedLlm([{ value: bad }, { value: bad }]);
    const result = await processMeeting({
      llm,
      transcript: TRANSCRIPT,
      context: CONTEXT,
      snapshot: demoSnapshot(),
      meetingId: MEETING_ID,
    });
    expect(llm.calls).toBe(2);
    expect(result.fallback).toBe(false);
    expect(result.changes.map((c) => c.after["title"])).toEqual([
      "Check the invoice totals for Acme Corp",
    ]);
    expect(result.changes.every((c) => (c.evidence ?? []).every((s) => spanMatchesTranscript(TRANSCRIPT, s)))).toBe(true);
  });

  it("collapses duplicate actions stated twice into one proposal", async () => {
    const transcript = [
      "Maya: I'll send the updated contract to Acme Corp by 2026-11-28.",
      "Arjun: Confirming — Maya sends the updated contract to Acme Corp by 2026-11-28.",
    ].join("\n");
    const extraction = {
      summary: "Contract action confirmed twice.",
      decisions: [],
      tasks: [
        {
          title: "Send the updated contract to Acme Corp",
          ownerName: "Maya",
          dueDate: "2026-11-28",
          action: "create",
          kind: "decision",
          evidence: [{ quote: "I'll send the updated contract to Acme Corp by 2026-11-28." }],
        },
        {
          title: "Send the updated contract to Acme Corp",
          ownerName: "Maya",
          dueDate: "2026-11-28",
          action: "create",
          kind: "decision",
          evidence: [{ quote: "Maya sends the updated contract to Acme Corp by 2026-11-28." }],
        },
      ],
      commitments: [],
      milestoneChanges: [],
    };
    const result = await processMeeting({
      llm: new ScriptedLlm([{ value: extraction }]),
      transcript,
      context: CONTEXT,
      snapshot: demoSnapshot(),
      meetingId: MEETING_ID,
    });
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0].evidence).toHaveLength(2);
  });

  it("flags conflicting milestone dates in both directions and blocks approval", async () => {
    const transcript = [
      "Maya: Move the Acme Payments Integration go-live to 22 November 2026.",
      "Arjun: I disagree — move go-live to 29 November 2026.",
    ].join("\n");
    const extraction = {
      summary: "Go-live dates conflict.",
      decisions: [],
      tasks: [],
      commitments: [],
      milestoneChanges: [
        {
          projectName: "Acme Payments Integration",
          milestoneName: "Go-live",
          newTargetDate: "2026-11-22",
          kind: "decision",
          evidence: [{ quote: "Move the Acme Payments Integration go-live to 22 November 2026." }],
        },
        {
          projectName: "Acme Payments Integration",
          milestoneName: "Go-live",
          newTargetDate: "2026-11-29",
          kind: "decision",
          evidence: [{ quote: "move go-live to 29 November 2026." }],
        },
      ],
    };
    const result = await processMeeting({
      llm: new ScriptedLlm([{ value: extraction }]),
      transcript,
      context: CONTEXT,
      snapshot: demoSnapshot(),
      meetingId: MEETING_ID,
    });
    expect(result.changes).toHaveLength(2);
    const [first, second] = result.changes;
    expect(first.conflictsWith).toEqual([second.id]);
    expect(second.conflictsWith).toEqual([first.id]);
    expect(first.unresolvedFields).toContain("conflict");
    expect(approvalBlockers(first).length).toBeGreaterThan(0);
    expect(approvalBlockers(second).length).toBeGreaterThan(0);
  });

  it("flags conflicts against still-pending proposals from earlier meetings", async () => {
    const transcript = "Maya: The Acme Payments Integration go-live milestone moves to 2026-12-01.";
    const pending: ProposedChange = {
      id: "00000000-0000-4000-8000-0000000000aa",
      type: "milestone_date",
      status: "pending",
      targetId: "ac0e0004-0004-4004-8004-000000000004",
      before: { targetDate: "2026-11-15" },
      after: { targetDate: "2026-11-22" },
      needsReview: false,
      sourceMeetingId: "00000000-0000-4000-8000-0000000000bb",
    };
    const extraction = {
      summary: "Go-live moves again.",
      decisions: [],
      tasks: [],
      commitments: [],
      milestoneChanges: [{
        projectName: "Acme Payments Integration",
        milestoneName: "Go-live",
        newTargetDate: "2026-12-01",
        kind: "decision",
        evidence: [{ quote: "go-live milestone moves to 2026-12-01" }],
      }],
    };
    const result = await processMeeting({
      llm: new ScriptedLlm([{ value: extraction }]),
      transcript,
      context: CONTEXT,
      snapshot: demoSnapshot(),
      meetingId: MEETING_ID,
      existingPending: [pending],
    });
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0].conflictsWith).toEqual([pending.id]);
  });

  it("drops a milestone change whose date is not an ISO date", async () => {
    const transcript = "Maya: Move go-live to Friday week.";
    const extraction = {
      summary: "Vague date.",
      decisions: [],
      tasks: [],
      commitments: [],
      milestoneChanges: [{
        projectName: "Acme Payments Integration",
        milestoneName: "Go-live",
        newTargetDate: "Friday week",
        kind: "decision",
        evidence: [{ quote: "Move go-live to Friday week." }],
      }],
    };
    const llm = new ScriptedLlm([{ value: extraction }, { value: extraction }]);
    const result = await processMeeting({
      llm,
      transcript,
      context: CONTEXT,
      snapshot: demoSnapshot(),
      meetingId: MEETING_ID,
    });
    expect(llm.calls).toBe(2);
    expect(result.changes).toEqual([]);
  });
});

describe("lead review reproduction: invented owners/dates need grounded evidence", () => {
  const TRANSCRIPT = "Maya: Review the invoice totals.";

  it("drops a task with invented owner/date and no evidence at all, even with every optional field omitted", async () => {
    const extraction = {
      summary: "Review noted.",
      decisions: [],
      tasks: [{
        title: "Review the invoice totals",
        ownerName: "Arjun",
        dueDate: "2027-09-15",
        action: "create",
      }],
      commitments: [],
      milestoneChanges: [],
    };
    const llm = new ScriptedLlm([{ value: extraction }, { value: extraction }]);
    const result = await processMeeting({
      llm,
      transcript: TRANSCRIPT,
      context: CONTEXT,
      snapshot: demoSnapshot(),
      meetingId: MEETING_ID,
    });
    expect(llm.calls).toBe(2);
    expect(result.changes).toEqual([]);
  });

  it("strips an owner and date the exact quote does not state, marking both unresolved", async () => {
    const extraction = {
      summary: "Review noted.",
      decisions: [],
      tasks: [{
        title: "Review the invoice totals",
        ownerName: "Arjun",
        dueDate: "2027-09-15",
        action: "create",
        kind: "decision",
        evidence: [{ quote: "Review the invoice totals." }],
      }],
      commitments: [],
      milestoneChanges: [],
    };
    const llm = new ScriptedLlm([{ value: extraction }, { value: extraction }]);
    const result = await processMeeting({
      llm,
      transcript: TRANSCRIPT,
      context: CONTEXT,
      snapshot: demoSnapshot(),
      meetingId: MEETING_ID,
    });
    expect(result.changes).toHaveLength(1);
    const change = result.changes[0];
    expect(change.after["ownerId"]).toBeNull();
    expect("dueDate" in change.after).toBe(false);
    expect(change.unresolvedFields).toContain("owner");
    expect(change.unresolvedFields).toContain("date");
    expect(change.needsReview).toBe(true);
    // Stripped fields cannot be invented by approval: nothing blocks, but
    // nothing invented is applied either.
    expect(approvalBlockers(change)).toEqual([]);
    expect(change.evidence?.[0].speaker).toBe("Maya");
  });

  it("keeps an owner the evidence speaker states and a date the quote states in words", async () => {
    const transcript = "Arjun: I'll review the invoice totals by 15 September 2027.";
    const extraction = {
      summary: "Review agreed.",
      decisions: [],
      tasks: [{
        title: "Review the invoice totals",
        ownerName: "Arjun",
        dueDate: "2027-09-15",
        action: "create",
        kind: "decision",
        evidence: [{ quote: "I'll review the invoice totals by 15 September 2027." }],
      }],
      commitments: [],
      milestoneChanges: [],
    };
    const result = await processMeeting({
      llm: new ScriptedLlm([{ value: extraction }]),
      transcript,
      context: CONTEXT,
      snapshot: demoSnapshot(),
      meetingId: MEETING_ID,
    });
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0].after).toMatchObject({ ownerId: "arjun", dueDate: "2027-09-15" });
    expect(result.changes[0].unresolvedFields ?? []).not.toContain("owner");
    expect(result.changes[0].unresolvedFields ?? []).not.toContain("date");
  });

  it("drops a milestone change whose ISO date the quote does not state", async () => {
    const transcript = "Maya: Move go-live to 22 November 2026.";
    const extraction = {
      summary: "Move stated.",
      decisions: [],
      tasks: [],
      commitments: [],
      milestoneChanges: [{
        projectName: "Acme Payments Integration",
        milestoneName: "Go-live",
        newTargetDate: "2027-09-15",
        kind: "decision",
        evidence: [{ quote: "Move go-live to 22 November 2026." }],
      }],
    };
    const llm = new ScriptedLlm([{ value: extraction }, { value: extraction }]);
    const result = await processMeeting({
      llm,
      transcript,
      context: CONTEXT,
      snapshot: demoSnapshot(),
      meetingId: MEETING_ID,
    });
    expect(llm.calls).toBe(2);
    expect(result.changes).toEqual([]);
  });
});

describe("lead review probe: the proposed action itself must be supported", () => {
  const TRANSCRIPT = "Maya: Review the invoice totals.";

  it("withholds an unrelated refund action attached to an exact quote", async () => {
    const extraction = {
      summary: "Review noted.",
      decisions: [],
      tasks: [{
        title: "Refund the customer in full",
        action: "create",
        kind: "decision",
        evidence: [{ quote: "Review the invoice totals." }],
      }],
      commitments: [],
      milestoneChanges: [],
    };
    const llm = new ScriptedLlm([{ value: extraction }, { value: extraction }]);
    const result = await processMeeting({
      llm,
      transcript: TRANSCRIPT,
      context: CONTEXT,
      snapshot: demoSnapshot(),
      meetingId: MEETING_ID,
    });
    expect(llm.calls).toBe(2);
    expect(result.changes).toEqual([]);
    expect(result.fallback).toBe(false);
  });

  it("drops a false decision the quote does not state, keeping the supported task", async () => {
    const extraction = {
      summary: "Review noted.",
      decisions: [{
        text: "Refund the customer in full",
        evidence: [{ quote: "Review the invoice totals." }],
      }],
      tasks: [{
        title: "Review the invoice totals",
        action: "create",
        kind: "decision",
        evidence: [{ quote: "Review the invoice totals." }],
      }],
      commitments: [],
      milestoneChanges: [],
    };
    const result = await processMeeting({
      llm: new ScriptedLlm([{ value: extraction }, { value: extraction }]),
      transcript: TRANSCRIPT,
      context: CONTEXT,
      snapshot: demoSnapshot(),
      meetingId: MEETING_ID,
    });
    expect(result.extraction.decisions).toEqual([]);
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0].after["title"]).toBe("Review the invoice totals");
  });

  it("preserves a paraphrased action the quote does state", async () => {
    const transcript = "Maya: I'll notify Acme Corp of the new date today.";
    const extraction = {
      summary: "Notification agreed.",
      decisions: [],
      tasks: [{
        title: "Notify Acme of the new date",
        ownerName: "Maya",
        action: "create",
        kind: "decision",
        evidence: [{ quote: "I'll notify Acme Corp of the new date today." }],
      }],
      commitments: [],
      milestoneChanges: [],
    };
    const result = await processMeeting({
      llm: new ScriptedLlm([{ value: extraction }]),
      transcript,
      context: CONTEXT,
      snapshot: demoSnapshot(),
      meetingId: MEETING_ID,
    });
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0].after).toMatchObject({
      title: "Notify Acme of the new date",
      ownerId: "maya",
    });
    expect(approvalBlockers(result.changes[0])).toEqual([]);
  });
});
