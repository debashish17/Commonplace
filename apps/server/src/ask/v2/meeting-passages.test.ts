import { describe, expect, it } from "vitest";
import {
  WORKSPACE_ID,
  DEMO_PROJECT,
  type AuthClaims,
  type EvidenceClaim,
  type EvidenceRef,
} from "@office/shared";
import { InMemoryRepo } from "../../db/repo.js";
import { createInMemoryMemoryStore, type MemoryStore } from "../../memory/store.js";
import { resetContexts } from "./context.js";
import { validateClaims, type CollectedEvidence, type StructuredFacts } from "./ground.js";
import { verifyAssertion } from "./assertions.js";
import { askV2Question } from "./pipeline.js";

/**
 * Phase 4A.3 meeting passages (docs/v2/PHASE_4_MEETING_PASSAGES.md):
 * a long meeting collected as several distinct passages must keep every
 * passage citable. Grounding binds a claim to the actual authorised
 * passage (exact excerpt + offsets + revision) it cites — never to the
 * last collected passage of the same meeting, and never to a pool of
 * words merged across passages. A fabricated or wrong-passage excerpt
 * fails even when the meeting id itself was retrieved.
 */

const M_LONG = "b1000000-0000-4000-8000-000000000001";
const M_OTHER = "b2000000-0000-4000-8000-000000000002";
const M_UNLINKED = "b3000000-0000-4000-8000-000000000003";

const P_EARLY =
  "The Acme Payments Integration checkout rehearsal is blocked because the signing certificate zephyrledger is missing and the release stays blocked.";
const P_LATE =
  "The Acme Payments Integration carrier onboarding is blocked because the customs paperwork quillpatched is missing and the release stays blocked.";
const P_OTHER =
  "The Acme Payments Integration webhook rehearsal is blocked because the provider callback lanternsignal is missing and the release stays blocked.";

function passageRef(
  sourceId: string,
  text: string,
  startOffset: number,
  revision = 1,
): EvidenceRef {
  return {
    sourceType: "meeting",
    sourceId,
    revision,
    authority: "statement",
    label: text.slice(0, 80),
    excerpt: text,
    startOffset,
    endOffset: startOffset + text.length,
  };
}

function collectedPassage(ref: EvidenceRef, values: string): CollectedEvidence {
  return { ref, values };
}

describe("validateClaims passage binding", () => {
  const collected: CollectedEvidence[] = [
    collectedPassage(passageRef(M_LONG, P_EARLY, 0), P_EARLY),
    collectedPassage(passageRef(M_LONG, P_LATE, P_EARLY.length + 1), P_LATE),
    collectedPassage(passageRef(M_OTHER, P_OTHER, 0), P_OTHER),
  ];

  it("keeps an earlier passage claim cited with its own excerpt/offsets", () => {
    const claims: EvidenceClaim[] = [
      { text: `Meeting statement: ${P_EARLY}`, evidence: [passageRef(M_LONG, P_EARLY, 0)] },
    ];
    const out = validateClaims(claims, collected);
    expect(out).toHaveLength(1);
    expect(out[0]!.evidence[0]).toMatchObject({
      sourceId: M_LONG,
      excerpt: P_EARLY,
      startOffset: 0,
      endOffset: P_EARLY.length,
    });
  });

  it("keeps the later passage and another meeting's passage independently", () => {
    const claims: EvidenceClaim[] = [
      { text: `Meeting statement: ${P_LATE}`, evidence: [passageRef(M_LONG, P_LATE, P_EARLY.length + 1)] },
      { text: `Meeting statement: ${P_OTHER}`, evidence: [passageRef(M_OTHER, P_OTHER, 0)] },
    ];
    expect(validateClaims(claims, collected)).toHaveLength(2);
  });

  it("rejects a claim whose text belongs to a different passage than the cited excerpt", () => {
    const claims: EvidenceClaim[] = [
      // Text is the early passage; the citation points at the late passage.
      { text: `Meeting statement: ${P_EARLY}`, evidence: [passageRef(M_LONG, P_LATE, P_EARLY.length + 1)] },
    ];
    expect(validateClaims(claims, collected)).toHaveLength(0);
  });

  it("rejects a fabricated excerpt even when the meeting id and revision exist", () => {
    const fabricated = passageRef(M_LONG, P_LATE, P_EARLY.length + 1);
    const claims: EvidenceClaim[] = [
      {
        text: `Meeting statement: ${P_LATE}`,
        evidence: [{ ...fabricated, excerpt: "The vendor portal zephyrledger is frozen forever.", startOffset: 0, endOffset: 48 }],
      },
    ];
    expect(validateClaims(claims, collected)).toHaveLength(0);
  });

  it("rejects mismatched offsets and mismatched revision for the cited passage", () => {
    const wrongOffsets: EvidenceClaim[] = [
      {
        text: `Meeting statement: ${P_EARLY}`,
        evidence: [{ ...passageRef(M_LONG, P_EARLY, 0), startOffset: P_EARLY.length + 1, endOffset: P_EARLY.length + 1 + P_EARLY.length }],
      },
    ];
    expect(validateClaims(wrongOffsets, collected)).toHaveLength(0);
    const wrongRevision: EvidenceClaim[] = [
      { text: `Meeting statement: ${P_EARLY}`, evidence: [{ ...passageRef(M_LONG, P_EARLY, 0), revision: 99 }] },
    ];
    expect(validateClaims(wrongRevision, collected)).toHaveLength(0);
  });

  it("does not pool supporting words across passages of the same meeting", () => {
    const claims: EvidenceClaim[] = [
      {
        text: "Meeting statement: zephyrledger quillpatched blocked missing release stays blocked.",
        evidence: [passageRef(M_LONG, P_EARLY, 0)],
      },
    ];
    expect(validateClaims(claims, collected)).toHaveLength(0);
  });
});

describe("verifyAssertion statement passage binding", () => {
  const facts: StructuredFacts = {
    milestones: new Map(),
    openCountByProject: new Map(),
    taskOwner: new Map(),
    taskTitle: new Map(),
    taskProject: new Map(),
    changeActual: new Map(),
    linkedMeetings: new Set([M_LONG]),
    statementPassages: new Map([
      [M_LONG, [
        { text: P_EARLY, revision: 1 },
        { text: P_LATE, revision: 2 },
      ]],
      [M_OTHER, [{ text: P_OTHER, revision: 1 }]],
    ]),
    projectName: new Map(),
    personName: new Map(),
  };
  const statement = (subjectId: string, excerpt: string, revision: number) => ({
    kind: "statement" as const,
    subjectKind: "meeting" as const,
    subjectId,
    excerpt,
    evidence: [{ sourceType: "meeting" as const, sourceId: subjectId, revision }],
  });

  it("accepts an excerpt from an earlier passage with that passage's revision", () => {
    expect(verifyAssertion(statement(M_LONG, P_EARLY, 1), facts)).toBe(true);
    expect(verifyAssertion(statement(M_LONG, "signing certificate zephyrledger is missing", 1), facts)).toBe(true);
    expect(verifyAssertion(statement(M_LONG, P_LATE, 2), facts)).toBe(true);
  });

  it("rejects an earlier-passage excerpt cited at the later passage's revision", () => {
    expect(verifyAssertion(statement(M_LONG, P_EARLY, 2), facts)).toBe(false);
    expect(verifyAssertion(statement(M_LONG, P_LATE, 1), facts)).toBe(false);
  });

  it("rejects excerpts spanning passages, pooled words, and other meetings' passages", () => {
    const spanning = `${P_EARLY.slice(-40).trim()} ${P_LATE.slice(0, 40).trim()}`;
    expect(verifyAssertion(statement(M_LONG, spanning, 1), facts)).toBe(false);
    expect(verifyAssertion(statement(M_LONG, "zephyrledger quillpatched blocked", 1), facts)).toBe(false);
    expect(verifyAssertion(statement(M_LONG, P_OTHER, 1), facts)).toBe(false);
    expect(verifyAssertion(statement(M_UNLINKED, P_EARLY, 1), facts)).toBe(false);
  });
});

// --- Real Ask behaviour over a synthetic long meeting ---------------------

const CLAIMS: AuthClaims = { userId: "maya", name: "Maya", workspaceId: WORKSPACE_ID };
const T0 = 1_700_000_000_000;

async function setupLongMeeting(): Promise<{ repo: InMemoryRepo; store: MemoryStore }> {
  resetContexts();
  const repo = new InMemoryRepo();
  const store = createInMemoryMemoryStore();
  const add = async (meetingId: string, chunks: Array<{ text: string; startOffset: number; occurredAt: number }>) => {
    await store.registerSource!(CLAIMS, "meeting", meetingId);
    await store.registerSource!(CLAIMS, "project", DEMO_PROJECT.id);
    await store.upsertDocuments(CLAIMS, chunks.map((c, i) => ({
      id: `${meetingId}:${i}`,
      workspaceId: WORKSPACE_ID,
      sourceType: "meeting" as const,
      sourceId: meetingId,
      revision: 1,
      authority: "statement" as const,
      text: c.text,
      speaker: null,
      startOffset: c.startOffset,
      endOffset: c.startOffset + c.text.length,
      occurredAt: c.occurredAt,
      contentHash: `${meetingId}:${i}`,
    })));
    await store.addLink!(CLAIMS, {
      workspaceId: WORKSPACE_ID, meetingId, entityKind: "project", entityId: DEMO_PROJECT.id,
      confidence: "explicit", source: "validated-context",
    });
  };
  await add(M_LONG, [
    { text: P_EARLY, startOffset: 0, occurredAt: T0 + 3_000 },
    { text: P_LATE, startOffset: P_EARLY.length + 1, occurredAt: T0 + 3_000 },
  ]);
  await add(M_OTHER, [
    { text: P_OTHER, startOffset: 0, occurredAt: T0 + 1_000 },
  ]);
  return { repo, store };
}

function stubLlm(assertions: unknown[] = []) {
  return {
    extractMeeting: async () => ({}),
    answer: async () => ({}),
    plan: async () => ({
      intents: ["why_delayed"],
      operations: ["structured_current", "fts_transcript"],
      entities: [],
      limit: 10,
      searchQueries: [],
    }),
    answerV2: async () => ({ assertions }),
  } as never;
}

function statementClaims(result: Awaited<ReturnType<typeof askV2Question>>) {
  if (result.kind === "abstained" || result.kind === "clarification") return [];
  return result.claims.filter((c) => /Meeting statement:/.test(c.text));
}

describe("Ask over multiple distinct passages of one meeting", () => {
  it("preserves the earlier passage alongside the later passage and another linked meeting", async () => {
    const { repo, store } = await setupLongMeeting();
    const result = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "Why is the Acme Payments Integration blocked?",
      llm: stubLlm(),
    });
    expect(result.kind).not.toBe("abstained");
    const claims = statementClaims(result);
    expect(claims.map((c) => c.text)).toContain(`Meeting statement: ${P_EARLY}`);
    expect(claims.map((c) => c.text)).toContain(`Meeting statement: ${P_LATE}`);
    expect(claims.map((c) => c.text)).toContain(`Meeting statement: ${P_OTHER}`);

    const earlyRef = claims
      .find((c) => c.text.includes("zephyrledger"))!
      .evidence.find((e) => e.sourceType === "meeting")!;
    expect(earlyRef).toMatchObject({
      sourceId: M_LONG, revision: 1, authority: "statement",
      excerpt: P_EARLY, startOffset: 0, endOffset: P_EARLY.length,
    });
    const lateRef = claims
      .find((c) => c.text.includes("quillpatched"))!
      .evidence.find((e) => e.sourceType === "meeting")!;
    expect(lateRef).toMatchObject({
      sourceId: M_LONG, revision: 1, authority: "statement",
      excerpt: P_LATE, startOffset: P_EARLY.length + 1, endOffset: P_EARLY.length + 1 + P_LATE.length,
    });
    const otherRef = claims
      .find((c) => c.text.includes("lanternsignal"))!
      .evidence.find((e) => e.sourceType === "meeting")!;
    expect(otherRef).toMatchObject({ sourceId: M_OTHER, excerpt: P_OTHER });
  });

  it("preserves earlier passages for an explicit historical (as-of) question", async () => {
    const { repo, store } = await setupLongMeeting();
    const result = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "Why was the Acme Payments Integration blocked as of 2026-01-01?",
      llm: stubLlm(),
    });
    expect(result.kind).not.toBe("abstained");
    const texts = statementClaims(result).map((c) => c.text);
    expect(texts).toContain(`Meeting statement: ${P_EARLY}`);
    expect(texts).toContain(`Meeting statement: ${P_LATE}`);
    expect(texts).toContain(`Meeting statement: ${P_OTHER}`);
  });

  it("rejects wrong-passage and fabricated model statements while retaining grounded passages and the structured deadline", async () => {
    const { repo, store } = await setupLongMeeting();
    const result = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "Why is the Acme Payments Integration blocked?",
      llm: stubLlm([
        // Earlier-passage excerpt at a revision no collected passage carries.
        { kind: "statement", subjectKind: "meeting", subjectId: M_LONG, excerpt: P_EARLY, evidence: [{ sourceType: "meeting", sourceId: M_LONG, revision: 99 }] },
        // Fabricated excerpt: meeting id exists, the words do not.
        { kind: "statement", subjectKind: "meeting", subjectId: M_LONG, excerpt: "The vendor zebraquux ledger is blocked and frozen.", evidence: [{ sourceType: "meeting", sourceId: M_LONG, revision: 1 }] },
        // Other meeting's passage attributed to the long meeting.
        { kind: "statement", subjectKind: "meeting", subjectId: M_LONG, excerpt: P_OTHER, evidence: [{ sourceType: "meeting", sourceId: M_LONG, revision: 1 }] },
      ]),
    });
    expect(result.kind).not.toBe("abstained");
    if (result.kind === "abstained" || result.kind === "clarification") return;
    expect(result.answer).not.toContain("zebraquux");
    expect(result.answer).toContain("zephyrledger");
    expect(result.answer).toContain("quillpatched");
    expect(result.answer).toContain("lanternsignal");
    // No rendered claim binds the other meeting's excerpt to the long meeting.
    for (const c of statementClaims(result)) {
      for (const e of c.evidence.filter((x) => x.sourceType === "meeting")) {
        if (e.excerpt === P_OTHER) expect(e.sourceId).toBe(M_OTHER);
      }
    }

    const status = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "What is the status of Acme Payments Integration?",
    });
    expect(status.kind).toBe("answer");
    if (status.kind !== "answer") return;
    // The structured milestone date (demo record: Go-live 2026-11-15) is
    // retained from the record itself, never from meeting passages.
    expect(status.answer).toContain("2026-11-15");
    const milestoneClaim = status.claims.find((c) => c.text.includes("2026-11-15"))!;
    expect(milestoneClaim.evidence.some((e) => e.sourceType === "milestone" && e.authority === "current")).toBe(true);
    expect(milestoneClaim.evidence.some((e) => e.sourceType === "meeting")).toBe(false);
  });
});
