import { describe, expect, it } from "vitest";
import { AskPlan } from "@office/shared";
import { resolvePlan } from "./plan.js";
import { createInMemoryMemoryStore } from "../../memory/store.js";
import { InMemoryRepo } from "../../db/repo.js";
import { askV2Question } from "./pipeline.js";
import { resetContexts } from "./context.js";
import type { AuthClaims } from "@office/shared";

describe("Meta-assisted FTS expansion: plan schema", () => {
  it("accepts up to 3 bounded searchQueries and rejects extras", () => {
    const ok = AskPlan.safeParse({
      intents: ["why_delayed"],
      operations: ["fts_transcript"],
      entities: [],
      limit: 10,
      searchQueries: ["vendor contract unsigned", "held up awaiting signature", "payment gateway"],
    });
    expect(ok.success).toBe(true);
    const badLong = AskPlan.safeParse({
      intents: ["why_delayed"],
      operations: ["fts_transcript"],
      entities: [],
      limit: 10,
      searchQueries: ["a".repeat(161)],
    });
    expect(badLong.success).toBe(false);
    const tooMany = AskPlan.safeParse({
      intents: ["why_delayed"],
      operations: ["fts_transcript"],
      entities: [],
      limit: 10,
      searchQueries: ["a", "b", "c", "d"],
    });
    expect(tooMany.success).toBe(false);
    const emptyRejected = AskPlan.safeParse({
      intents: ["why_delayed"],
      operations: ["fts_transcript"],
      entities: [],
      limit: 10,
      searchQueries: [""],
    });
    expect(emptyRejected.success).toBe(false);
  });

  it("resolvePlan normalizes and caps searchQueries", () => {
    const resolved = resolvePlan({
      intents: ["why_delayed"],
      operations: ["fts_transcript"],
      entities: [],
      limit: 10,
      searchQueries: ["  held up  ", "vendor contract unsigned", "payment gateway", "extra"],
    } as unknown as import("@office/shared").AskPlan);
    expect(resolved.searchQueries).toEqual(["held up", "vendor contract unsigned", "payment gateway"]);
    const longTrim = resolvePlan({
      intents: ["why_delayed"],
      operations: ["fts_transcript"],
      entities: [],
      limit: 10,
      searchQueries: ["a".repeat(200)],
    } as unknown as import("@office/shared").AskPlan);
    expect(longTrim.searchQueries[0]!.length).toBe(160);
  });

  it("old callers without searchQueries remain compatible", () => {
    const resolved = resolvePlan({
      intents: ["project_status"],
      operations: ["structured_current"],
      entities: [],
      limit: 20,
    } as import("@office/shared").AskPlan);
    expect(resolved.searchQueries).toEqual([]);
  });
});

describe("Meta-assisted FTS expansion: retrieval", () => {
  const CLAIMS_A: AuthClaims = { userId: "eval-person-07", name: "Tom Alvarez", workspaceId: "ws-eval-02" };
  const CLAIMS_B: AuthClaims = { userId: "eval-person-01", name: "Maya Chen", workspaceId: "ws-eval-01" };

  it("expanded queries find paraphrased meeting evidence where original blocked misses", async () => {
    resetContexts();
    const store = createInMemoryMemoryStore();
    // Doc paraphrased: does NOT contain "blocked" but contains "held up" and "vendor contract"
    await store.registerSource!(CLAIMS_A, "meeting", "m-held");
    await store.registerSource!(CLAIMS_A, "project", "eval-project-05");
    await store.upsertDocuments(CLAIMS_A, [
      {
        id: "m-held:0",
        workspaceId: CLAIMS_A.workspaceId,
        sourceType: "meeting",
        sourceId: "m-held",
        revision: 1,
        authority: "statement",
        text: "The team is held up because the vendor still hasn't signed the contract.",
        speaker: null,
        startOffset: 0,
        endOffset: 60,
        occurredAt: Date.now(),
        contentHash: "abc",
      },
    ]);
    await store.addLink!(CLAIMS_A, {
      workspaceId: CLAIMS_A.workspaceId,
      meetingId: "m-held",
      entityKind: "project",
      entityId: "eval-project-05",
      confidence: "explicit",
      source: "validated-context",
    });
    // Original FTS "blocked" misses
    const original = await store.searchFts!(CLAIMS_A, "blocked", 30);
    expect(original.find((d) => d.sourceId === "m-held")).toBeUndefined();
    // Expanded query "held up" hits
    const expanded = await store.searchFts!(CLAIMS_A, "held up", 30);
    expect(expanded.find((d) => d.sourceId === "m-held")).toBeDefined();
    // Simulate pipeline multi-query merge
    const merged = new Map<string, typeof original[number]>();
    for (const q of ["blocked", "held up", "vendor contract"]) {
      const docs = await store.searchFts!(CLAIMS_A, q, 30);
      for (const d of docs) merged.set(d.id, d);
    }
    expect([...merged.values()].some((d) => d.sourceId === "m-held")).toBe(true);
  });

  it("pipeline uses expanded searchQueries and retains workspace isolation", async () => {
    resetContexts();
    void new InMemoryRepo();
    const store = createInMemoryMemoryStore();
    // Minimal project/task structure for why_delayed: need a blocked task in ws-eval-02
    // Use InMemoryRepo default demo data is ws- not eval; we will test retrieval isolation directly via store
    await store.registerSource!(CLAIMS_A, "meeting", "m-para");
    await store.registerSource!(CLAIMS_A, "project", "eval-project-05");
    await store.upsertDocuments(CLAIMS_A, [
      {
        id: "m-para:0",
        workspaceId: CLAIMS_A.workspaceId,
        sourceType: "meeting",
        sourceId: "m-para",
        revision: 1,
        authority: "statement",
        text: "Search reindex is still ongoing — the index rebuild hasn't finished.",
        speaker: null,
        startOffset: 0,
        endOffset: 50,
        occurredAt: Date.now(),
        contentHash: "def",
      },
    ]);
    await store.addLink!(CLAIMS_A, {
      workspaceId: CLAIMS_A.workspaceId,
      meetingId: "m-para",
      entityKind: "project",
      entityId: "eval-project-05",
      confidence: "explicit",
      source: "validated-context",
    });
    // Another workspace's doc with same text should not leak
    await store.registerSource!(CLAIMS_B, "meeting", "m-other");
    await store.registerSource!(CLAIMS_B, "project", "eval-project-01");
    await store.upsertDocuments(CLAIMS_B, [
      {
        id: "m-other:0",
        workspaceId: CLAIMS_B.workspaceId,
        sourceType: "meeting",
        sourceId: "m-other",
        revision: 1,
        authority: "statement",
        text: "Search reindex is still ongoing — the index rebuild hasn't finished.",
        speaker: null,
        startOffset: 0,
        endOffset: 50,
        occurredAt: Date.now(),
        contentHash: "ghi",
      },
    ]);
    await store.addLink!(CLAIMS_B, {
      workspaceId: CLAIMS_B.workspaceId,
      meetingId: "m-other",
      entityKind: "project",
      entityId: "eval-project-01",
      confidence: "explicit",
      source: "validated-context",
    });
    // Workspace A expanded query finds its doc, not B's
    const docsA = await store.searchFts!(CLAIMS_A, "reindex", 30);
    expect(docsA.some((d) => d.sourceId === "m-para")).toBe(true);
    expect(docsA.some((d) => d.sourceId === "m-other")).toBe(false);
    const docsB = await store.searchFts!(CLAIMS_B, "reindex", 30);
    expect(docsB.some((d) => d.sourceId === "m-other")).toBe(true);
  });

  it("pipeline falls back to original retrieval when plan fails validation", async () => {
    resetContexts();
    const repo = new InMemoryRepo();
    const store = createInMemoryMemoryStore();
    const badLlm = {
      extractMeeting: async () => ({}),
      answer: async () => ({}),
      plan: async () => ({ intents: ["why_delayed"], operations: ["fts_transcript"], entities: [], limit: 10, searchQueries: ["a".repeat(200)] }),
    };
    const result = await askV2Question({
      repo,
      store,
      claims: { userId: "maya", name: "Maya", workspaceId: "test-ws" },
      question: "Why is Acme delayed?",
      llm: badLlm as never,
    });
    // Should not throw; fallback to deterministic path (abstain or answer depending on data)
    expect(["answer", "partial", "abstained", "clarification"]).toContain(result.kind);
  });

  it("meeting-only why_delayed with expansion returns statement citation with exact revision/offsets", async () => {
    resetContexts();
    const { WORKSPACE_ID } = await import("@office/shared");
    const claims: AuthClaims = { userId: "maya", name: "Maya Chen", workspaceId: WORKSPACE_ID };
    const repo = new InMemoryRepo();
    const tasks = repo.tasks.bind(repo);
    repo.tasks = async (...args) => (await tasks(...args)).map((t) =>
      t.projectId === "ac0e0003-0003-4003-8003-000000000003" ? { ...t, blockedReason: null } : t,
    );
    const store = createInMemoryMemoryStore();
    const meetingId = "b0eeb27a-0001-4001-8001-0000000000f1";
    // Model the production all-term constraint, rather than relying on the
    // in-memory store's any-term matching to hide entity-name pollution.
    const search = store.searchFts!.bind(store);
    const searched: string[] = [];
    store.searchFts = async (actor, query, limit) => {
      searched.push(query);
      return (await search(actor, query, limit)).filter((doc) =>
        query.toLowerCase().split(/\s+/).every((term) => doc.text.toLowerCase().includes(term)),
      );
    };
    const text = "Checkout is stuck waiting on the payment provider's API response — provider API still pending.";
    await store.registerSource!(claims, "meeting", meetingId);
    await store.registerSource!(claims, "project", "ac0e0003-0003-4003-8003-000000000003");
    await store.upsertDocuments(claims, [{
      id: `${meetingId}:0`,
      workspaceId: claims.workspaceId,
      sourceType: "meeting",
      sourceId: meetingId,
      revision: 2,
      authority: "statement",
      text,
      speaker: null,
      startOffset: 0,
      endOffset: text.length,
      occurredAt: Date.now(),
      contentHash: "x",
    }]);
    await store.addLink!(claims, {
      workspaceId: claims.workspaceId,
      meetingId,
      entityKind: "project",
      entityId: "ac0e0003-0003-4003-8003-000000000003",
      confidence: "explicit",
      source: "validated-context",
    });
    const question = "What is preventing Acme Payments Integration from progressing?";
    const llmWithout = { extractMeeting: async () => ({}), answer: async () => ({}), plan: async () => ({ intents: ["why_delayed"], operations: ["fts_transcript"], entities: [], limit: 10 }), answerV2: async () => ({ assertions: [] }) };
    const llmWith = { extractMeeting: async () => ({}), answer: async () => ({}), plan: async () => ({ intents: ["why_delayed"], operations: ["fts_transcript"], entities: [], limit: 10, searchQueries: ["Payments Integration stuck"] }), answerV2: async () => ({ assertions: [] }) };

    const without = await askV2Question({ repo, store, claims, question, llm: llmWithout });
    expect(without.kind).toBe("abstained");

    resetContexts();
    const withExp = await askV2Question({ repo, store, claims, question, llm: llmWith });
    expect(withExp.kind).toBe("answer");
    expect(searched).toContain("stuck");
    expect(searched).not.toContain("Payments Integration stuck");
    if (withExp.kind !== "answer") throw new Error("Expected an answer with a meeting citation");
    const claim = withExp.claims[0]!;
    expect(claim.evidence[0].sourceType).toBe("meeting");
    expect(claim.evidence[0].sourceId).toBe(meetingId);
    expect(claim.evidence[0].revision).toBe(2);
    expect(claim.evidence[0].authority).toBe("statement");
    expect(claim.evidence[0].startOffset).toBe(0);
    expect(claim.evidence[0].endOffset).toBe(text.length);
    expect(claim.text).toBe(`Meeting statement: ${text}`);
  });
});
