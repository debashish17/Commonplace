import { describe, expect, it } from "vitest";
import {
  EvidenceSpan,
  ExtractionResult,
  ProposedChange,
  actionIsSupported,
  actionSupportCoverage,
  approvalBlockers,
  dateIsStatedInQuotes,
  groundEvidenceSpans,
  spanMatchesTranscript,
  speakerAtOffset,
  type ProposedChange as ProposedChangeData,
} from "./index.js";

const TRANSCRIPT = [
  "Maya: Let's move go-live to 2026-11-22.",
  "Arjun: I will fix the webhook by 2026-11-20.",
  "Maya: Let's move go-live to 2026-11-22.",
].join("\n");

function change(overrides: Partial<ProposedChangeData> = {}): ProposedChangeData {
  return ProposedChange.parse({
    id: "00000000-0000-4000-8000-000000000001",
    type: "task_create",
    status: "pending",
    targetId: null,
    before: null,
    after: { title: "Do it" },
    needsReview: false,
    sourceMeetingId: "00000000-0000-4000-8000-000000000002",
    ...overrides,
  });
}

describe("EvidenceSpan grounding (Phase 3, 3A.1)", () => {
  it("anchors an unoffset quote at its exact transcript offsets with the line speaker", () => {
    const { grounded, failures } = groundEvidenceSpans(TRANSCRIPT, [
      { quote: "I will fix the webhook by 2026-11-20." },
    ]);
    expect(failures).toEqual([]);
    expect(grounded).toHaveLength(1);
    expect(grounded[0].speaker).toBe("Arjun");
    expect(spanMatchesTranscript(TRANSCRIPT, grounded[0])).toBe(true);
    expect(TRANSCRIPT.slice(grounded[0].start, grounded[0].end)).toBe(grounded[0].quote);
  });

  it("rejects invented and altered quotations instead of anchoring them", () => {
    const { grounded, failures } = groundEvidenceSpans(TRANSCRIPT, [
      { quote: "I will ship it on Friday, guaranteed." },
      { quote: "Let's move go-live to 2026-11-25." },
    ]);
    expect(grounded).toEqual([]);
    expect(failures).toHaveLength(2);
  });

  it("corrects wrong model offsets when the quote itself is verbatim", () => {
    const { grounded, failures } = groundEvidenceSpans(TRANSCRIPT, [
      { quote: "Let's move go-live to 2026-11-22.", start: 0, end: 5 },
    ]);
    expect(failures).toEqual([]);
    expect(spanMatchesTranscript(TRANSCRIPT, grounded[0])).toBe(true);
  });

  it("fails exact-offset validation when offsets slice different text", () => {
    expect(spanMatchesTranscript(TRANSCRIPT, { quote: "move go-live", start: 0, end: 12 })).toBe(false);
    expect(spanMatchesTranscript(TRANSCRIPT, { quote: "Maya: Let's" })).toBe(false);
  });

  it("derives the speaker from the line prefix, overriding a wrong supplied speaker", () => {
    expect(speakerAtOffset(TRANSCRIPT, TRANSCRIPT.indexOf("I will fix"))).toBe("Arjun");
    const { grounded } = groundEvidenceSpans(TRANSCRIPT, [
      { quote: "I will fix the webhook by 2026-11-20.", speaker: "Maya" },
    ]);
    expect(grounded[0].speaker).toBe("Arjun");
  });

  it("dedupes repeated spans and picks the declared speaker's occurrence", () => {
    const { grounded, failures } = groundEvidenceSpans(TRANSCRIPT, [
      { quote: "Let's move go-live to 2026-11-22." },
      { quote: "Let's move go-live to 2026-11-22." },
    ]);
    expect(failures).toEqual([]);
    expect(grounded).toHaveLength(1);
    expect(grounded[0].speaker).toBe("Maya");
  });

  it("rejects spans with only one offset or a backwards range", () => {
    expect(EvidenceSpan.safeParse({ quote: "x", start: 1 }).success).toBe(false);
    expect(EvidenceSpan.safeParse({ quote: "x", start: 5, end: 5 }).success).toBe(false);
    expect(EvidenceSpan.safeParse({ quote: "x", ts: 123 }).success).toBe(false);
  });
});

describe("Phase 3 extraction and proposal contract", () => {
  it("accepts new-style items and rejects smuggled fields", () => {
    const parsed = ExtractionResult.safeParse({
      summary: "s",
      decisions: [{ text: "d", evidence: [{ quote: "Let's move go-live to 2026-11-22." }] }],
      tasks: [{
        title: "Fix webhook",
        action: "create",
        kind: "suggestion",
        evidence: [{ quote: "I will fix the webhook by 2026-11-20." }],
        unresolvedFields: ["owner"],
      }],
      commitments: [],
      milestoneChanges: [],
    });
    expect(parsed.success).toBe(true);
    expect(ExtractionResult.safeParse({
      summary: "s", decisions: [], tasks: [{ title: "t", action: "create", confidence: 0.9 }],
      commitments: [], milestoneChanges: [],
    }).success).toBe(false);
  });

  it("measures action support by content-token coverage, not keywords", () => {
    // The lead review probe: an exact quote about reviewing totals does
    // not support an unrelated refund action.
    expect(actionSupportCoverage("Refund the customer in full", ["Review the invoice totals."])).toBe(0);
    expect(actionIsSupported("Refund the customer in full", ["Review the invoice totals."])).toBe(false);
    // A paraphrase reusing the quote's content words is supported.
    expect(actionIsSupported("Notify Acme of the new date", ["tell Acme Corp about the changed date"])).toBe(true);
    // Stemming bridges send/sending across action and quote.
    expect(actionIsSupported("Sending the contract", ["I'll send the updated contract tomorrow"])).toBe(true);
    // Dates stated in words or ISO both count as stated.
    expect(dateIsStatedInQuotes(["moves to 22 November 2026"], "2026-11-22")).toBe(true);
    expect(dateIsStatedInQuotes(["by 2026-11-22"], "2026-11-22")).toBe(true);
    expect(dateIsStatedInQuotes(["Review the invoice totals."], "2027-09-15")).toBe(false);
  });

  it("blocks approval at decision time when the action or date is unsupported by the evidence", () => {
    const unsupported = change({
      after: { title: "Refund the customer in full" },
      evidence: [{ quote: "Review the invoice totals.", start: 6, end: 32, speaker: "Maya" }],
    });
    expect(approvalBlockers(unsupported).join(" ")).toContain("not supported by its evidence");
    // Legacy proposals without evidence keep their old behaviour.
    expect(approvalBlockers(change({ after: { title: "Refund the customer in full" } }))).toEqual([]);
    const badDate = change({
      type: "milestone_date",
      targetId: "ac0e0004-0004-4004-8004-000000000004",
      after: { targetDate: "2027-09-15" },
      evidence: [{ quote: "Review the invoice totals.", start: 6, end: 32, speaker: "Maya" }],
    });
    expect(approvalBlockers(badDate).join(" ")).toContain("date is not stated in its evidence");
  });

  it("blocks prohibitions and questions passed off as decisions", () => {
    const proposal = (quote: string, kind: "decision" | "suggestion") =>
      change({ kind, after: { title: "Refund the customer in full" }, evidence: [{ quote }] });
    for (const quote of ["Do not refund the customer in full.", "Should we refund the customer in full?"]) {
      expect(approvalBlockers(proposal(quote, "decision")).length).toBeGreaterThan(0);
    }
    expect(approvalBlockers(proposal("Should we refund the customer in full?", "suggestion"))).toEqual([]);
  });

  it("keeps legacy proposals valid and blocker-free only when they can apply", () => {
    expect(approvalBlockers(change())).toEqual([]);
    expect(approvalBlockers(change({ type: "milestone_date", targetId: null })).length).toBeGreaterThan(0);
    expect(approvalBlockers(change({
      conflictsWith: ["00000000-0000-4000-8000-000000000099"],
    }))).toContain("conflicts with another proposal");
    expect(approvalBlockers(change({ unresolvedFields: ["owner"] }))).toEqual([]);
    expect(approvalBlockers(change({ unresolvedFields: ["account"] })).join(" ")).toContain("account");
  });
});
