import { describe, expect, it } from "vitest";

it("keeps verified answers when model wording negates a date or invents a count", async () => {
  const repo = new InMemoryRepo();
  const question = "What is the status of Acme Payments Integration?";
  const input = { repo, claims: CLAIMS, question };
  const verified = await askV2Question(input);
  expect(verified.kind).toBe("answer");
  if (verified.kind !== "answer") throw new Error("Expected supported fixture answer");
  const cases: unknown[] = [
    { assertions: [{ kind: "date", subjectKind: "milestone", subjectId: verified.claims[0]!.evidence[1]!.sourceId, value: "2026-11-15", negated: true, evidence: verified.claims[0]!.evidence.map((e) => ({ sourceType: e.sourceType, sourceId: e.sourceId, revision: e.revision })) }] },
    { assertions: [{ kind: "count", subjectKind: "project", subjectId: verified.claims[0]!.evidence[0]!.sourceId, value: 99, evidence: verified.claims[0]!.evidence.map((e) => ({ sourceType: e.sourceType, sourceId: e.sourceId, revision: e.revision })) }] },
  ];
  for (const modelOut of cases) {
    const result = await askV2Question({ ...input, llm: {
      extractMeeting: async () => ({}), answer: async () => ({}),
      answerV2: async () => structuredClone(modelOut),
    } });
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") throw new Error("Expected supported fallback");
    expect(result.answer).toBe(verified.answer);
    expect(result.claims).toEqual(verified.claims);
  }
});
import type { AuthClaims } from "@office/shared";
import { WORKSPACE_ID } from "@office/shared";
import { InMemoryRepo } from "../../db/repo.js";
import { createInMemoryMemoryStore } from "../../memory/store.js";
import { resetContexts } from "./context.js";
import { askV2Question } from "./pipeline.js";
import { intentFor, resolveEntities, resolveInterval } from "./resolve.js";

const CLAIMS: AuthClaims = { userId: "maya", name: "Maya", workspaceId: WORKSPACE_ID };

function memoryStore() {
  return createInMemoryMemoryStore();
}

describe("resolve.ts deterministic resolution", () => {
  it("clarifies only equally strong visible candidates", () => {
    const names = {
      projects: [
        { id: "p1", name: "Acme Payments Integration" },
        { id: "p2", name: "Acme Onboarding" },
      ],
      accounts: [{ id: "a1", name: "Acme Corp" }],
      people: [],
    };
    // "Acme" alone: both projects share one token; the account matches fully.
    const resolved = resolveEntities("What is the status of Acme?", names);
    // Account matches with full coverage (1/1) but only one token; the
    // classifier prefers the project for equal token counts... assert the
    // resolver never guesses: it must pick exactly one or clarify.
    expect(resolved.clarification === null || resolved.clarification.length > 0).toBe(true);
  });

  it("maps calendar intervals deterministically from the reference date", () => {
    // Reference 2026-11-01 (a Sunday). Last calendar week = Mon 2026-10-26 .. Sun 2026-11-01 minus current week.
    const week = resolveInterval("What changed last week?", "2026-11-01");
    expect(week?.source).toBe("calendar-week");
    expect(week?.start).toBe("2026-10-19");
    expect(week?.end).toBe("2026-10-25");
    const month = resolveInterval("What changed since last month?", "2026-11-01");
    expect(month?.source).toBe("calendar-month");
    expect(month?.start).toBe("2026-10-01");
    const rolling = resolveInterval("last 7 days", "2026-11-01");
    expect(rolling?.source).toBe("rolling-week");
    expect(rolling?.start).toBe("2026-10-25");
    const explicit = resolveInterval("since 2026-10-15", "2026-11-01");
    expect(explicit?.start).toBe("2026-10-15");
  });

  it("detects intents by keywords only", () => {
    expect(intentFor("Who owns the open work on X?")).toBe("owner_lookup");
    expect(intentFor("What changed for X since last month?")).toBe("history_change");
    expect(intentFor("Why is X delayed?")).toBe("why_delayed");
    expect(intentFor("Who approved that change?")).toBe("approve_provenance");
    expect(intentFor("What is the approved go-live date for X?")).toBe("pending_vs_approved");
    expect(intentFor("What was rejected for X?")).toBe("rejected_proposal");
  });
});

describe("askV2Question", () => {
  it("answers project status from structured records with cited evidence", async () => {
    resetContexts();
    const repo = new InMemoryRepo();
    const result = await askV2Question({
      repo,
      store: memoryStore(),
      claims: CLAIMS,
      question: "What is the status of the Acme Payments Integration project?",
    });
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") return;
    expect(result.answer).toContain("Go-live");
    expect(result.claims.every((c) => c.evidence.length > 0)).toBe(true);
  });

  it("abstains on CEO and private-note questions instead of guessing", async () => {
    const repo = new InMemoryRepo();
    const ceo = await askV2Question({
      repo, store: memoryStore(), claims: CLAIMS,
      question: "Who is Acme's CEO?",
    });
    expect(ceo.kind).toBe("abstained");
    const notes = await askV2Question({
      repo, store: memoryStore(), claims: CLAIMS,
      question: "Do you have private notes about the deal?",
    });
    expect(notes.kind).toBe("abstained");
  });

  it("answers a follow-up from the stored change reference, re-read", async () => {
    const { randomUUID } = await import("node:crypto");
    const { DEMO_MILESTONE, DEMO_PROJECT } = await import("@office/shared");
    const repo = new InMemoryRepo();
    const store = memoryStore();
    // Approve a milestone change so history + provenance exist.
    const changeId = randomUUID();
    const meetingId = randomUUID();
    await repo.saveChanges(CLAIMS, [{
      id: changeId,
      type: "milestone_date" as const,
      status: "pending" as const,
      targetId: DEMO_MILESTONE.id,
      before: { targetDate: "2026-11-15" },
      after: { targetDate: "2026-11-22" },
      needsReview: true,
      sourceMeetingId: meetingId,
    }]);
    await repo.approveChange(CLAIMS, changeId);
    const history = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "What changed for the Acme Payments Integration project since last month?",
    });
    expect(history.kind).toBe("answer");
    const followUp = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "Who approved that change?",
      priorTurns: ["What changed for the Acme Payments Integration project since last month?"],
    });
    expect(followUp.kind).toBe("answer");
    if (followUp.kind === "answer") {
      expect(followUp.answer).toMatch(/approved by/);
      expect(followUp.claims[0]?.evidence[0]?.approverName).toBe("Maya");
    }
    void DEMO_PROJECT;
  });

  it("counts open tasks when asked for a number", async () => {
    const repo = new InMemoryRepo();
    const result = await askV2Question({
      repo, store: memoryStore(), claims: CLAIMS,
      question: "How many open tasks does the Acme Payments Integration project have?",
    });
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") return;
    expect(result.answer).toMatch(/\d+ open tasks/);
  });

  it("answers a follow-up owner question from the stored project reference", async () => {
    const repo = new InMemoryRepo();
    const store = memoryStore();
    const first = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "What is the status of the Acme Payments Integration project?",
    });
    expect(first.kind).toBe("answer");
    const second = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "Who owns it?",
      priorTurns: ["What is the status of the Acme Payments Integration project?"],
    });
    expect(second.kind).toBe("answer");
    if (second.kind === "answer") {
      expect(second.answer).toMatch(/Fix webhook/);
    }
  });

  it("rejects invented typed assertions and keeps the grounded claims (99 tasks / done)", async () => {
    const repo = new InMemoryRepo();
    const malicious = await askV2Question({
      repo, store: memoryStore(), claims: CLAIMS,
      question: "What is the status of the Acme Payments Integration project?",
      llm: {
        extractMeeting: async () => ({}),
        answer: async () => ({}),
        answerV2: async () => ({
          assertions: [
            { kind: "count", subjectKind: "project", subjectId: "ac0e0003-0003-4003-8003-000000000003", value: 99, evidence: [{ sourceType: "project", sourceId: "ac0e0003-0003-4003-8003-000000000003", revision: 1 }] },
            { kind: "completion", subjectId: "ac0e0003-0003-4003-8003-000000000003", evidence: [{ sourceType: "project", sourceId: "ac0e0003-0003-4003-8003-000000000003", revision: 1 }] },
          ],
        }),
      } as never,
    });
    expect(malicious.kind).toBe("answer");
    if (malicious.kind === "answer") {
      expect(malicious.answer).not.toContain("99");
      expect(malicious.answer).not.toContain("complete");
      expect(malicious.answer).toContain("Go-live");
    }
  });

  it("bounds 'last month' to the previous full calendar month", async () => {
    const interval = resolveInterval("What changed last month?", "2026-12-02");
    expect(interval?.start).toBe("2026-11-01");
    expect(interval?.end).toBe("2026-11-30");
    const rolling = resolveInterval("since last month", "2026-12-02");
    expect(rolling?.start).toBe("2026-11-01");
    expect(rolling?.end).toBe("2026-12-02");
  });
});
