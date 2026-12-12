import { describe, expect, it } from "vitest";
import { groundEvidenceSpans, type ExtractionResult } from "@office/shared";
import { LABELLED_CASES, type LabelledCase } from "./cases.js";
import { scoreExtraction, summarizeScores } from "./scoring.js";

/** Builds the gold extraction for a case, with evidence grounded to exact offsets. */
function perfectExtraction(labelled: LabelledCase): ExtractionResult {
  const ground = (quote: string, speaker?: string) => {
    const { grounded, failures } = groundEvidenceSpans(labelled.transcript, [
      { quote, ...(speaker !== undefined ? { speaker } : {}) },
    ]);
    expect(failures, `${labelled.id} quote should occur verbatim: ${quote}`).toEqual([]);
    return grounded;
  };
  const expected = labelled.expected;
  return {
    summary: "labelled case",
    decisions: (expected.decisions ?? []).map((text) => ({ text })),
    tasks: expected.tasks.map((t) => ({
      title: t.title,
      action: t.action ?? "create",
      ...(t.ownerName ? { ownerName: t.ownerName } : {}),
      ...(t.dueDate ? { dueDate: t.dueDate } : {}),
      kind: t.kind ?? "decision",
      evidence: ground(t.evidenceQuote, t.speaker),
      unresolvedFields: [
        ...(t.ownerName === null ? ["owner" as const] : []),
        ...(t.dueDate === null ? ["date" as const] : []),
      ],
    })),
    commitments: expected.commitments.map((c) => ({
      text: c.text,
      accountName: c.accountName,
      ...(c.dueDate ? { dueDate: c.dueDate } : {}),
      kind: c.kind ?? "commitment",
      evidence: ground(c.evidenceQuote, c.speaker),
    })),
    milestoneChanges: expected.milestoneChanges.map((m) => ({
      projectName: m.projectName,
      milestoneName: m.milestoneName,
      newTargetDate: m.newTargetDate,
      kind: m.kind ?? "decision",
      evidence: ground(m.evidenceQuote, m.speaker),
    })),
  };
}

function caseById(id: string): LabelledCase {
  const found = LABELLED_CASES.find((c) => c.id === id);
  if (!found) throw new Error(`unknown case ${id}`);
  return found;
}

describe("labelled cases (3A.1)", () => {
  it("every gold evidence quote occurs verbatim in its transcript", () => {
    for (const labelled of LABELLED_CASES) {
      perfectExtraction(labelled);
    }
  });

  it("scores a faithful extraction at F1 1 with no invented fields", () => {
    const labelled = caseById("dev-suggestion-not-decision");
    const score = scoreExtraction(labelled, perfectExtraction(labelled), labelled.transcript);
    expect(score.items.tasks).toEqual({ tp: 1, fp: 0, fn: 0 });
    expect(score.kind).toMatchObject({ correct: 1, total: 1, suggestionAsDecision: 0 });
    expect(score.owner.correct).toBe(1);
    expect(score.date.correct).toBe(1);
    expect(score.evidence).toMatchObject({ correctItems: 1, totalItems: 1, validSpans: 1, totalSpans: 1 });
  });

  it("flags invented owners, dates and invalid evidence spans", () => {
    const labelled = caseById("dev-unknown-owner-date");
    const extraction = perfectExtraction(labelled);
    extraction.tasks[0] = {
      ...extraction.tasks[0],
      ownerName: "Maya",
      dueDate: "2026-12-01",
      evidence: [{ quote: "check the invoice totals", start: 0, end: 5 }],
    };
    const score = scoreExtraction(labelled, extraction, labelled.transcript);
    expect(score.owner.invented).toBe(1);
    expect(score.date.invented).toBe(1);
    expect(score.evidence.correctItems).toBe(0);
    expect(score.evidence.validSpans).toBe(0);
  });

  it("flags a suggestion silently turned into a decision", () => {
    const labelled = caseById("dev-suggestion-not-decision");
    const extraction = perfectExtraction(labelled);
    extraction.tasks[0] = { ...extraction.tasks[0], kind: "decision" };
    const score = scoreExtraction(labelled, extraction, labelled.transcript);
    expect(score.kind.suggestionAsDecision).toBe(1);
    expect(score.kind.correct).toBe(0);
  });

  it("summarises the dev split at F1 1 for faithful extractions", () => {
    const scores = LABELLED_CASES.filter((c) => c.split === "dev").map((labelled) =>
      scoreExtraction(labelled, perfectExtraction(labelled), labelled.transcript),
    );
    const summary = summarizeScores(scores);
    expect(summary.cases).toBe(6);
    expect(summary.itemF1).toBe(1);
    expect(summary.inventedOwnerRate).toBe(0);
    expect(summary.inventedDateRate).toBe(0);
    expect(summary.evidenceSpanValidityRate).toBe(1);
  });
});
