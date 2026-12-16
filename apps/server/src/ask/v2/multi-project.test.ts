import { describe, expect, it } from "vitest";
import { WORKSPACE_ID, DEMO_PROJECT, type AuthClaims, type Milestone, type Project, type Task } from "@office/shared";
import { InMemoryRepo } from "../../db/repo.js";
import { createInMemoryMemoryStore, type MemoryStore } from "../../memory/store.js";
import type { MemoryDocument } from "../../memory/documents.js";
import { askV2Question } from "./pipeline.js";
import { resetContexts } from "./context.js";

/**
 * Multi-project blocker story (Phase 2 finish): separately cited reasons
 * per project, meeting statements distinguished from current records, and
 * a partial answer when one project has no recorded blocker evidence.
 *
 * Local harness only: InMemoryRepo + InMemoryMemoryStore with an all-term
 * filter modelling Postgres plainto_tsquery semantics (as in
 * expansion.test.ts). This is NOT a Postgres result; the corrected
 * Postgres replay in docs/benchmarks/v2/multi-project-blockers.ts still
 * requires real Postgres.
 */

const CLAIMS: AuthClaims = { userId: "maya", name: "Maya", workspaceId: WORKSPACE_ID };
const GLOBEX_ID = "ac0e0103-0103-4003-8003-000000000103";
const INITECH_ID = "ac0e0203-0203-4003-8003-000000000203";
const M_ACME = "ac0e0301-0301-4001-8001-000000000301";
const M_GLOBEX = "ac0e0302-0302-4001-8001-000000000302";
const M_MISLEADING = "ac0e0303-0303-4001-8001-000000000303";
const ACME_TEXT = "Acme Payments integration is stuck waiting on payment provider API — provider API still pending.";
const GLOBEX_TEXT = "Globex CRM held up by search reindex — index rebuild hasn't finished.";
const MISLEADING_TEXT = "Globex CRM is blocked due to vendor contract delay — vendor still hasn't signed.";

interface RepoMaps {
  projectsById: Map<string, Project>;
  milestonesById: Map<string, Milestone>;
  tasksById: Map<string, Task>;
}

async function setup(opts: { clearAcmeBlocked?: boolean } = {}): Promise<{ repo: InMemoryRepo; store: MemoryStore }> {
  resetContexts();
  const repo = new InMemoryRepo();
  const maps = repo as unknown as RepoMaps;
  maps.projectsById.set(GLOBEX_ID, { id: GLOBEX_ID, accountId: DEMO_PROJECT.accountId, name: "Globex CRM", ownerId: "maya" });
  maps.projectsById.set(INITECH_ID, { id: INITECH_ID, accountId: DEMO_PROJECT.accountId, name: "Initech Portal", ownerId: "maya" });
  maps.milestonesById.set("ac0e0104-0104-4004-8004-000000000104", { id: "ac0e0104-0104-4004-8004-000000000104", projectId: GLOBEX_ID, name: "Launch", targetDate: "2026-12-20", status: "upcoming", sourceMeetingId: null });
  maps.milestonesById.set("ac0e0204-0204-4004-8004-000000000204", { id: "ac0e0204-0204-4004-8004-000000000204", projectId: INITECH_ID, name: "Release", targetDate: "2026-12-25", status: "upcoming", sourceMeetingId: null });
  maps.tasksById.set("ac0e0111-0111-4011-8011-000000000111", { id: "ac0e0111-0111-4011-8011-000000000111", projectId: GLOBEX_ID, accountId: null, title: "Reindex search", ownerId: "maya", dueDate: null, status: "todo", blockedReason: null, sourceMeetingId: null });
  maps.tasksById.set("ac0e0211-0211-4011-8011-000000000211", { id: "ac0e0211-0211-4011-8011-000000000211", projectId: INITECH_ID, accountId: null, title: "Setup infra", ownerId: "maya", dueDate: null, status: "todo", blockedReason: null, sourceMeetingId: null });
  if (opts.clearAcmeBlocked) {
    for (const t of maps.tasksById.values()) {
      if (t.projectId === DEMO_PROJECT.id) t.blockedReason = null;
    }
  }
  const store = createInMemoryMemoryStore();
  const search = store.searchFts!.bind(store);
  store.searchFts = async (actor: AuthClaims, query: string, limit: number): Promise<MemoryDocument[]> =>
    (await search(actor, query, limit)).filter((doc) =>
      query.toLowerCase().split(/\s+/).filter(Boolean).every((term) => doc.text.toLowerCase().includes(term)),
    );
  for (const [meetingId, projectId, text] of [
    [M_ACME, DEMO_PROJECT.id, ACME_TEXT],
    [M_GLOBEX, GLOBEX_ID, GLOBEX_TEXT],
  ] as const) {
    await store.registerSource!(CLAIMS, "meeting", meetingId);
    await store.registerSource!(CLAIMS, "project", projectId);
    await store.upsertDocuments(CLAIMS, [{
      id: `${meetingId}:0`, workspaceId: WORKSPACE_ID, sourceType: "meeting", sourceId: meetingId,
      revision: 2, authority: "statement", text, speaker: null,
      startOffset: 0, endOffset: text.length, occurredAt: Date.now(), contentHash: meetingId,
    }]);
    await store.addLink!(CLAIMS, { workspaceId: WORKSPACE_ID, meetingId, entityKind: "project", entityId: projectId, confidence: "explicit", source: "record-link" });
  }
  // Misleading meeting exists in the workspace but is explicitly linked nowhere.
  await store.registerSource!(CLAIMS, "meeting", M_MISLEADING);
  await store.upsertDocuments(CLAIMS, [{
    id: `${M_MISLEADING}:0`, workspaceId: WORKSPACE_ID, sourceType: "meeting", sourceId: M_MISLEADING,
    revision: 2, authority: "statement", text: MISLEADING_TEXT, speaker: null,
    startOffset: 0, endOffset: MISLEADING_TEXT.length, occurredAt: Date.now(), contentHash: M_MISLEADING,
  }]);
  await store.registerSource!(CLAIMS, "project", INITECH_ID);
  return { repo, store };
}

function stubLlm(answerV2: () => Promise<unknown>, searchQueries: string[] = ["held up reindex", "stuck waiting"]) {
  return {
    extractMeeting: async () => ({}),
    answer: async () => ({}),
    plan: async () => ({
      intents: ["why_delayed"],
      operations: ["structured_current", "fts_transcript"],
      entities: [],
      limit: 10,
      searchQueries,
    }),
    answerV2,
  };
}

const acmeStatementAssertion = {
  assertions: [{
    kind: "statement", subjectKind: "meeting", subjectId: M_ACME, excerpt: ACME_TEXT,
    evidence: [{ sourceType: "meeting", sourceId: M_ACME, revision: 2 }],
  }],
};

describe("multi-project blockers", () => {
  it("does not treat an ordinary linked project update as blocker evidence", async () => {
    const { repo, store } = await setup();
    const text = "Globex CRM kickoff completed successfully. The team celebrated the launch.";
    await store.upsertDocuments(CLAIMS, [{
      id: `${M_GLOBEX}:0`, workspaceId: WORKSPACE_ID, sourceType: "meeting", sourceId: M_GLOBEX,
      revision: 3, authority: "statement", text, speaker: null, startOffset: 0,
      endOffset: text.length, occurredAt: Date.now(), contentHash: "ordinary-update",
    }]);
    const result = await askV2Question({ repo, store, claims: CLAIMS,
      question: "What is holding up Acme Payments Integration and Globex CRM?",
      llm: stubLlm(async () => ({ assertions: [] }), []) as never,
    });
    expect(result.kind).toBe("partial");
    if (result.kind !== "partial") return;
    expect(result.answer).not.toContain("celebrated");
    expect(result.missing.join(" ")).toContain("Globex CRM");
  });

  it("answers two projects separately: current blocked task vs linked meeting statement", async () => {
    const { repo, store } = await setup();
    const result = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "What is holding up Acme Payments Integration and Globex CRM?",
      llm: stubLlm(async () => ({ assertions: [] })) as never,
    });
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") return;
    expect(result.answer).toContain("Acme Payments Integration — Blocked: Waiting on the vendor fix");
    expect(result.answer).toContain(`Globex CRM — Meeting statement: ${GLOBEX_TEXT}`);
    // Unlinked misleading meeting is never cited for either project.
    expect(result.answer).not.toContain(MISLEADING_TEXT);
    const globexClaim = result.claims.find((c) => c.text.startsWith("Globex CRM — Meeting statement:"));
    expect(globexClaim).toBeDefined();
    const meetingRef = globexClaim!.evidence.find((e) => e.sourceType === "meeting");
    expect(meetingRef).toMatchObject({ sourceId: M_GLOBEX, revision: 2, authority: "statement", startOffset: 0, endOffset: GLOBEX_TEXT.length });
    expect(meetingRef!.excerpt).toBe(GLOBEX_TEXT);
    const acmeBlocked = result.claims.find((c) => c.text.startsWith("Acme Payments Integration — Blocked:"));
    expect(acmeBlocked).toBeDefined();
    expect(acmeBlocked!.evidence.some((e) => e.sourceType === "task" && e.authority === "current")).toBe(true);
  });

  it("preserves the supported project and explicitly names missing evidence for the other", async () => {
    const { repo, store } = await setup();
    const result = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "What is holding up Acme Payments Integration and Initech Portal?",
      llm: stubLlm(async () => ({ assertions: [] })) as never,
    });
    expect(result.kind).toBe("partial");
    if (result.kind !== "partial") return;
    expect(result.answer).toContain("Acme Payments Integration — Blocked: Waiting on the vendor fix");
    expect(result.missing).toEqual([
      "No blocked reason is recorded for Initech Portal in current records; absence of evidence is not evidence of being unblocked.",
    ]);
    expect(result.answer).not.toContain("Initech Portal —");
    expect(result.claims.every((c) => c.evidence.every((e) => e.sourceId !== INITECH_ID))).toBe(true);
  });

  it("retrieves each project when generated phrases bundle synonyms or project names (all-term FTS)", async () => {
    // Live-style plans: "held up stuck" can never all-term match one statement
    // ("held up" in Globex, "stuck" in Acme), and "Globex CRM blocked" matches
    // nothing once entity terms are stripped. Single-term decomposition plus
    // per-project name terms must still find the linked Globex statement.
    const { repo, store } = await setup();
    const result = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "What is holding up Acme Payments Integration and Globex CRM?",
      llm: stubLlm(async () => ({ assertions: [] }), ["held up stuck", "Acme Payments blocked", "Globex CRM blocked"]) as never,
    });
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") return;
    expect(result.answer).toContain("Acme Payments Integration — Blocked: Waiting on the vendor fix");
    expect(result.answer).toContain(`Globex CRM — Meeting statement: ${GLOBEX_TEXT}`);
    expect(result.answer).not.toContain(MISLEADING_TEXT);
  });

  it("retrieves a linked statement via its project name when generated phrases carry no matching term", async () => {
    const { repo, store } = await setup();
    const result = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "What is holding up Acme Payments Integration and Globex CRM?",
      llm: stubLlm(async () => ({ assertions: [] }), ["Globex CRM blocked", "CRM progress stuck", "Globex CRM delay"]) as never,
    });
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") return;
    expect(result.answer).toContain(`Globex CRM — Meeting statement: ${GLOBEX_TEXT}`);
    expect(result.answer).not.toContain(MISLEADING_TEXT);
  });

  it("retrieves per-project linked evidence deterministically when the plan omits searchQueries", async () => {
    const { repo, store } = await setup();
    const result = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "What is holding up Acme Payments Integration and Globex CRM?",
      llm: stubLlm(async () => ({ assertions: [] }), []) as never,
    });
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") return;
    expect(result.answer).toContain(`Globex CRM — Meeting statement: ${GLOBEX_TEXT}`);
    expect(result.answer).not.toContain(MISLEADING_TEXT);
  });

  it("keeps the partial answer when a well-formed model statement assertion is offered", async () => {
    const { repo, store } = await setup();
    const result = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "What is holding up Acme Payments Integration and Initech Portal?",
      llm: stubLlm(async () => acmeStatementAssertion) as never,
    });
    expect(result.kind).toBe("partial");
    if (result.kind !== "partial") return;
    expect(result.missing[0]).toContain("No blocked reason is recorded for Initech Portal");
    expect(result.answer).toContain("Acme Payments Integration — Blocked: Waiting on the vendor fix");
  });

  it("preserves linked blocker retrieval and exact citations when planning hangs past the request deadline", async () => {
    const { repo, store } = await setup();
    let answerCalls = 0;
    let planAborted = false;
    const hangingPlan = {
      extractMeeting: async () => ({}),
      answer: async () => ({}),
      plan: (input?: { signal?: AbortSignal }) =>
        new Promise<never>((_resolve, reject) => {
          input?.signal?.addEventListener("abort", () => {
            planAborted = true;
            reject(new Error("AbortError"));
          }, { once: true });
        }),
      answerV2: async () => {
        answerCalls += 1;
        return { assertions: [] };
      },
    };
    const started = Date.now();
    const result = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "What is holding up Acme Payments Integration and Globex CRM?",
      llm: hangingPlan as never,
      requestTimeoutMs: 300,
    });
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(planAborted).toBe(true);
    expect(answerCalls).toBe(0);
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") return;
    expect(result.answer).toContain("Acme Payments Integration — Blocked: Waiting on the vendor fix");
    expect(result.answer).toContain(`Globex CRM — Meeting statement: ${GLOBEX_TEXT}`);
    expect(result.answer).not.toContain(MISLEADING_TEXT);
    const meetingRef = result.claims
      .find((c) => c.text.startsWith("Globex CRM — Meeting statement:"))!
      .evidence.find((e) => e.sourceType === "meeting");
    expect(meetingRef).toMatchObject({
      sourceId: M_GLOBEX, revision: 2, authority: "statement",
      excerpt: GLOBEX_TEXT, startOffset: 0, endOffset: GLOBEX_TEXT.length,
    });
  });

  it("preserves linked blocker retrieval and exact citations when the answer stage hangs", async () => {
    const { repo, store } = await setup();
    const hangingAnswer = {
      extractMeeting: async () => ({}),
      answer: async () => ({}),
      plan: async () => ({
        intents: ["why_delayed"],
        operations: ["structured_current", "fts_transcript"],
        entities: [],
        limit: 10,
        searchQueries: ["held up reindex", "stuck waiting"],
      }),
      // Ignores abort: bounded by the shared request deadline race.
      answerV2: () => new Promise<never>(() => {}),
    };
    const started = Date.now();
    const result = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "What is holding up Acme Payments Integration and Globex CRM?",
      llm: hangingAnswer as never,
      requestTimeoutMs: 600,
    });
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") return;
    expect(result.answer).toContain("Acme Payments Integration — Blocked: Waiting on the vendor fix");
    expect(result.answer).toContain(`Globex CRM — Meeting statement: ${GLOBEX_TEXT}`);
    expect(result.answer).not.toContain(MISLEADING_TEXT);
    const meetingRef = result.claims
      .find((c) => c.text.startsWith("Globex CRM — Meeting statement:"))!
      .evidence.find((e) => e.sourceType === "meeting");
    expect(meetingRef).toMatchObject({
      sourceId: M_GLOBEX, revision: 2, authority: "statement",
      excerpt: GLOBEX_TEXT, startOffset: 0, endOffset: GLOBEX_TEXT.length,
    });
  });

  it("preserves exact meeting citation fields when a model statement assertion is rendered", async () => {
    const { repo, store } = await setup({ clearAcmeBlocked: true });
    const result = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "What is preventing Acme Payments Integration from progressing?",
      llm: stubLlm(async () => acmeStatementAssertion) as never,
    });
    expect(result.kind).toBe("answer");
    if (result.kind !== "answer") return;
    const meetingRef = result.claims[0]!.evidence.find((e) => e.sourceType === "meeting");
    expect(meetingRef).toMatchObject({
      sourceId: M_ACME, revision: 2, authority: "statement",
      excerpt: ACME_TEXT, startOffset: 0, endOffset: ACME_TEXT.length,
    });
  });
});
