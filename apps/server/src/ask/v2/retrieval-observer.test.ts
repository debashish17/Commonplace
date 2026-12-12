import { WORKSPACE_ID, type AuthClaims } from "@office/shared";
import { describe, expect, it } from "vitest";
import { InMemoryRepo } from "../../db/repo.js";
import { createInMemoryMemoryStore } from "../../memory/store.js";
import { resetContexts } from "./context.js";
import type { CollectedEvidence } from "./ground.js";
import {
  askV2Question,
  rankCollectedEvidence,
  type RetrievedEvidenceEvent,
} from "./pipeline.js";

const CLAIMS: AuthClaims = { userId: "maya", name: "Maya", workspaceId: WORKSPACE_ID };

function memoryStore() {
  return createInMemoryMemoryStore();
}

function ev(sourceType: string, sourceId: string, authority = "current"): CollectedEvidence {
  return {
    ref: {
      sourceType: sourceType as never,
      sourceId,
      revision: 1,
      authority: authority as never,
      label: sourceId,
    },
    values: sourceId,
  };
}

describe("rankCollectedEvidence (intent-aware ranking)", () => {
  const flags = new Map([
    ["t-blocked", { open: true, blocked: true }],
    ["t-open", { open: true, blocked: false }],
    ["t-done", { open: false, blocked: false }],
  ]);
  const order = (items: CollectedEvidence[]) => items.map((i) => i.ref.sourceId);

  it("keeps identity first, then approved changes and their meetings for history", () => {
    const collected = [
      ev("project", "p"), ev("milestone", "m"),
      ev("task", "t-open"), ev("task", "t-blocked"), ev("task", "t-done"),
      ev("change", "c-approved", "approved"), ev("meeting", "mtg-1", "statement"),
      ev("change", "c-pending", "pending"),
    ];
    expect(order(rankCollectedEvidence(collected, ["history_change"], flags)))
      .toEqual(["p", "m", "c-approved", "mtg-1", "c-pending", "t-open", "t-blocked", "t-done"]);
  });

  it("puts the rejected change first among content for rejected proposals", () => {
    const collected = [
      ev("project", "p"), ev("milestone", "m"), ev("task", "t-open"),
      ev("change", "c-approved", "approved"), ev("change", "c-rejected", "rejected"),
    ];
    expect(order(rankCollectedEvidence(collected, ["rejected_proposal"], flags)))
      .toEqual(["p", "m", "c-rejected", "c-approved", "t-open"]);
  });

  it("puts open tasks before changes for pure owner questions", () => {
    const collected = [
      ev("project", "p"), ev("milestone", "m"),
      ev("change", "c-approved", "approved"),
      ev("task", "t-done"), ev("task", "t-open"),
    ];
    expect(order(rankCollectedEvidence(collected, ["owner_lookup"], flags)))
      .toEqual(["p", "m", "t-open", "c-approved", "t-done"]);
  });

  it("multi-intent: scarce approved change before enumerable tasks, identity still first", () => {
    const collected = [
      ev("project", "p"), ev("milestone", "m"),
      ev("task", "t-open"), ev("task", "t-blocked"), ev("task", "t-done"),
      ev("change", "c-approved", "approved"), ev("meeting", "mtg-1", "statement"),
    ];
    const ranked = rankCollectedEvidence(
      collected,
      ["project_status", "owner_lookup", "history_change"],
      flags,
    );
    expect(order(ranked)).toEqual(["p", "m", "c-approved", "mtg-1", "t-open", "t-blocked", "t-done"]);
  });

  it("why-delayed: blocked tasks and statement meetings before other tasks/changes", () => {
    const collected = [
      ev("project", "p"), ev("milestone", "m"),
      ev("task", "t-open"), ev("task", "t-blocked"),
      ev("change", "c-approved", "approved"), ev("meeting", "mtg-blocked", "statement"),
    ];
    expect(order(rankCollectedEvidence(collected, ["why_delayed"], flags)))
      .toEqual(["p", "m", "t-blocked", "mtg-blocked", "c-approved", "t-open"]);
  });

  it("account leads only for account-status questions, not incidental matches", () => {
    const ownerCollected = [
      ev("project", "p"), ev("milestone", "m"), ev("task", "t-open"),
      ev("account", "a"), ev("change", "c-approved", "approved"),
    ];
    expect(order(rankCollectedEvidence(ownerCollected, ["owner_lookup"], flags)))
      .toEqual(["p", "m", "t-open", "a", "c-approved"]);
    const accountCollected = [
      ev("milestone", "m"), ev("account", "a"), ev("project", "p"), ev("task", "t-open"),
    ];
    expect(order(rankCollectedEvidence(accountCollected, ["account_status"], flags)))
      .toEqual(["a", "p", "m", "t-open"]);
  });

  it("is stable within a tier and does not mutate the input", () => {
    const collected = [ev("task", "t-open"), ev("project", "p"), ev("task", "t-blocked")];
    const ranked = rankCollectedEvidence(collected, ["project_status"], flags);
    expect(order(ranked)).toEqual(["p", "t-open", "t-blocked"]);
    expect(order(collected)).toEqual(["t-open", "p", "t-blocked"]);
  });
});

describe("retrieval observer (optional, content-free)", () => {
  it("emits ranked authorised evidence before the answer stage, without record content", async () => {
    resetContexts();
    const events: RetrievedEvidenceEvent[] = [];
    let observedBeforeAnswerStage = false;
    const result = await askV2Question({
      repo: new InMemoryRepo(),
      store: memoryStore(),
      claims: CLAIMS,
      question: "What is the status of the Acme Payments Integration project?",
      onRetrievedEvidence: (event) => {
        events.push(event);
      },
      llm: {
        extractMeeting: async () => ({}),
        answer: async () => ({}),
        answerV2: async () => {
          // Answer-stage (rendering) runs in finishAskV2, after retrieval.
          observedBeforeAnswerStage = events.length > 0;
          return { assertions: [] };
        },
      } as never,
    });
    expect(result.kind).toBe("answer");
    expect(observedBeforeAnswerStage).toBe(true);
    expect(events).toHaveLength(1);
    const evidence = events[0]!.evidence;
    expect(evidence.length).toBeGreaterThan(2);
    // Rank 1..n in retrieval (collection) order: project, then milestone.
    expect(evidence.map((e) => e.rank)).toEqual(evidence.map((_, i) => i + 1));
    expect(evidence[0]?.sourceType).toBe("project");
    expect(evidence[1]?.sourceType).toBe("milestone");
    // Content-free: identifiers and provenance only — never labels, values
    // or excerpts from workspace records.
    for (const item of evidence) {
      expect(Object.keys(item).sort()).toEqual([
        "authority",
        "rank",
        "revision",
        "sourceId",
        "sourceType",
      ]);
    }
    // Retrieval is not final citations: the status answer cites only
    // project+milestone, but retrieval also surfaced task evidence.
    if (result.kind === "answer") {
      const cited = new Set(result.claims.flatMap((c) => c.evidence.map((e) => e.sourceId)));
      expect(cited.size).toBe(2);
      expect(evidence.some((e) => e.sourceType === "task" && !cited.has(e.sourceId))).toBe(true);
    }
  });

  it("a throwing observer never changes the answer", async () => {
    resetContexts();
    const plain = await askV2Question({
      repo: new InMemoryRepo(),
      store: memoryStore(),
      claims: CLAIMS,
      question: "What is the status of the Acme Payments Integration project?",
    });
    resetContexts();
    const observed = await askV2Question({
      repo: new InMemoryRepo(),
      store: memoryStore(),
      claims: CLAIMS,
      question: "What is the status of the Acme Payments Integration project?",
      onRetrievedEvidence: () => {
        throw new Error("observer boom");
      },
    });
    expect(observed).toEqual(plain);
  });

  it("does not emit when no retrieval runs (excluded topic abstains first)", async () => {
    resetContexts();
    const events: RetrievedEvidenceEvent[] = [];
    const result = await askV2Question({
      repo: new InMemoryRepo(),
      store: memoryStore(),
      claims: CLAIMS,
      question: "Who is Acme's CEO?",
      onRetrievedEvidence: (event) => events.push(event),
    });
    expect(result.kind).toBe("abstained");
    expect(events).toHaveLength(0);
  });

  it("emits the re-read change evidence on the approve-provenance follow-up path", async () => {
    const { randomUUID } = await import("node:crypto");
    const { DEMO_MILESTONE } = await import("@office/shared");
    resetContexts();
    const repo = new InMemoryRepo();
    const store = memoryStore();
    const changeId = randomUUID();
    await repo.saveChanges(CLAIMS, [{
      id: changeId,
      type: "milestone_date" as const,
      status: "pending" as const,
      targetId: DEMO_MILESTONE.id,
      before: { targetDate: "2026-11-15" },
      after: { targetDate: "2026-11-22" },
      needsReview: true,
      sourceMeetingId: randomUUID(),
    }]);
    await repo.approveChange(CLAIMS, changeId);
    await askV2Question({
      repo, store, claims: CLAIMS,
      question: "What changed for the Acme Payments Integration project since last month?",
    });
    const events: RetrievedEvidenceEvent[] = [];
    const followUp = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "Who approved that change?",
      priorTurns: ["What changed for the Acme Payments Integration project since last month?"],
      onRetrievedEvidence: (event) => events.push(event),
    });
    expect(followUp.kind).toBe("answer");
    expect(events).toHaveLength(1);
    expect(events[0]!.evidence).toEqual([
      expect.objectContaining({ rank: 1, sourceType: "change", sourceId: changeId }),
    ]);
  });
});
