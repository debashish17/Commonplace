/**
 * Paired finish runner: demonstrates meeting-only evidence via expansion.
 * Reuses saved live plans first, zero new transport for offline replay.
 * Shows same records/actors/intents/operations with expansion toggled only.
 * Verbatim statement rendering with actual revision/offsets, statement authority.
 * Includes blocked baseline, full-question baseline, and expanded merge diagnostics.
 */
import { InMemoryRepo } from "../../db/repo.js";
import { createInMemoryMemoryStore } from "../../memory/store.js";
import { askV2Question } from "./pipeline.js";
import { resetContexts } from "./context.js";
import type { AuthClaims } from "@office/shared";

import type { MemoryDocument } from "../../memory/documents.js";
const PROJECT_ID = "ac0e0003-0003-4003-8003-000000000003"; // Acme Payments Integration
const TASK_ID = "ac0e0011-0011-4011-8011-000000000011";
const MEETING_ID = "b0eeb27a-0001-4001-8001-0000000000f1";
const DOC_REVISION = 2; // not hardcoded 1, to verify binding


// Saved live plan (reuse) – from dev-meta-02, bounded 3 phrases, validated
const PLAN_WITH = {
  intents: ["why_delayed" as const],
  operations: ["structured_current" as const, "structured_history" as const, "fts_transcript" as const],
  entities: [],
  limit: 10,
  searchQueries: ["Acme Payments blocked", "Payments Integration stuck", "integration held up"],
};
const PLAN_WITHOUT = {
  intents: ["why_delayed" as const],
  operations: ["structured_current" as const, "structured_history" as const, "fts_transcript" as const],
  entities: [],
  limit: 10,
};

function fakeLlm(plan: typeof PLAN_WITH | typeof PLAN_WITHOUT) {
  return {
    extractMeeting: async () => ({}),
    answer: async () => ({}),
    plan: async () => plan,
    answerV2: async () => ({ assertions: [] }),
  };
}

async function main() {
  const DEMO_WS = (await import("@office/shared")).WORKSPACE_ID;
  const claimsDemo: AuthClaims = { userId: "maya", name: "Maya Chen", workspaceId: DEMO_WS };

  resetContexts();
  const repo = new InMemoryRepo();
  const store = createInMemoryMemoryStore();

  // Clear blockedReason on the demo task to make it meeting-only
  const tasks = repo.tasks.bind(repo);
  repo.tasks = async (...args) => (await tasks(...args)).map((task) =>
    task.id === TASK_ID ? { ...task, blockedReason: null, status: "todo" as const } : task,
  );

  const meetingText = "Checkout is stuck waiting on the payment provider's API response — provider API still pending.";
  // Compute offsets: we mimic chunk start 0, end = text length, revision = 2
  const doc = {
    id: `${MEETING_ID}:0`,
    workspaceId: DEMO_WS,
    sourceType: "meeting" as const,
    sourceId: MEETING_ID,
    revision: DOC_REVISION,
    authority: "statement" as const,
    text: meetingText,
    speaker: null,
    startOffset: 0,
    endOffset: meetingText.length,
    occurredAt: Date.now(),
    contentHash: "finish-hash",
  };

  await store.registerSource!(claimsDemo, "meeting", MEETING_ID);
  await store.registerSource!(claimsDemo, "project", PROJECT_ID);
  await store.upsertDocuments(claimsDemo, [doc]);
  await store.addLink!(claimsDemo, {
    workspaceId: DEMO_WS,
    meetingId: MEETING_ID,
    entityKind: "project",
    entityId: PROJECT_ID,
    confidence: "explicit",
    source: "validated-context",
  });

  // Other workspace leak check
  const otherClaims: AuthClaims = { userId: "other", name: "Other", workspaceId: "ws-other" };
  await store.registerSource!(otherClaims, "meeting", "b0eeb27a-0002-4002-8002-0000000000f2");
  await store.registerSource!(otherClaims, "project", PROJECT_ID);
  await store.upsertDocuments(otherClaims, [{ ...doc, id: "b0eeb27a-0002-4002-8002-0000000000f2:0", workspaceId: "ws-other", sourceId: "b0eeb27a-0002-4002-8002-0000000000f2" }]);
  await store.addLink!(otherClaims, { workspaceId: "ws-other", meetingId: "b0eeb27a-0002-4002-8002-0000000000f2", entityKind: "project", entityId: PROJECT_ID, confidence: "explicit", source: "validated-context" });

  const question = "What is preventing Acme Payments Integration from progressing?";

  // Diagnostics: blocked, full question, expanded
  const blockedDocs = await store.searchFts!(claimsDemo, "blocked", 30);
  const questionDocs = await store.searchFts!(claimsDemo, question, 30);
  const expandedQueries = PLAN_WITH.searchQueries;
  const expandedMerged = new Map<string, MemoryDocument>();
  for (const q of ["blocked", ...expandedQueries]) {
    const docs = await store.searchFts!(claimsDemo, q, 30);
    for (const d of docs) expandedMerged.set(d.id, d);
  }
  const blockedHit = blockedDocs.some((d) => d.sourceId === MEETING_ID);
  const questionHit = questionDocs.some((d) => d.sourceId === MEETING_ID);
  const expandedHit = [...expandedMerged.values()].some((d) => d.sourceId === MEETING_ID);
  const leaked = [...expandedMerged.values()].some((d) => d.sourceId === "b0eeb27a-0002-4002-8002-0000000000f2") || blockedDocs.some((d) => d.sourceId === "b0eeb27a-0002-4002-8002-0000000000f2");

  // Pipeline without expansion
  resetContexts();
  const without = await askV2Question({
    repo,
    store,
    claims: claimsDemo,
    question,
    llm: fakeLlm(PLAN_WITHOUT),
  });

  resetContexts();
  const withExp = await askV2Question({
    repo,
    store,
    claims: claimsDemo,
    question,
    llm: fakeLlm(PLAN_WITH),
  });

  // Verify revision/offset binding for withExp if it has meeting citation
  const expandedClaims = "claims" in withExp ? withExp.claims : [];
  const baselineClaims = "claims" in without ? without.claims : [];
  const citesMeeting = (claims: typeof expandedClaims) => claims.some((c) =>
    c.evidence.some((e) => e.sourceType === "meeting" && e.sourceId === MEETING_ID),
  );
  const withMeetingEvidence = citesMeeting(expandedClaims);
  const citesNewMeeting = withMeetingEvidence && !citesMeeting(baselineClaims);
  const evidence = expandedClaims.flatMap((c) => c.evidence).find((e) => e.sourceType === "meeting");
  const result = {
    generatedAt: new Date().toISOString(),
    note: "offline paired replay, identical records/actors/intents/operations, toggle only expansion; actual revision/offset binding, statement authority; Postgres FTS outside this offline replay",
    workspace: DEMO_WS,
    projectId: PROJECT_ID,
    meetingId: MEETING_ID,
    doc: { id: doc.id, sourceId: doc.sourceId, revision: doc.revision, text: doc.text, startOffset: doc.startOffset, endOffset: doc.endOffset },
    question,
    planWithout: PLAN_WITHOUT,
    planWith: PLAN_WITH,
    diagnostic: {
      blockedQuery: "blocked",
      blockedHit,
      blockedCount: blockedDocs.filter((d) => d.sourceId === MEETING_ID).length,
      fullQuestion: question,
      questionHit,
      questionCount: questionDocs.filter((d) => d.sourceId === MEETING_ID).length,
      expandedQueries,
      expandedHit,
      expandedCount: [...expandedMerged.values()].filter((d) => d.sourceId === MEETING_ID).length,
      leaked,
    },
    without_expansion: {
      kind: without.kind,
      answer: "answer" in without ? without.answer : undefined,
      claims: baselineClaims,
      citesNewMeeting: false,
    },
    with_expansion: {
      kind: withExp.kind,
      answer: "answer" in withExp ? withExp.answer : undefined,
      claims: expandedClaims,
      evidenceRef: evidence ?? null,
      citesNewMeeting,
      sourceText: withMeetingEvidence ? doc.text : null,
    },
    budgets: { resultLimit: 30, tokenBudget: "bounded", requestTimeout: 30000 },
    postgresFts: { note: "Offline replay uses in-memory FTS. Postgres ranking is unverified here." },
  };

  console.log(JSON.stringify(result, null, 2));
  // Write artifacts
  const fs = await import("node:fs/promises");
  const output = new URL("../../../../../docs/benchmarks/v2/meta-retrieval-finish-paired.json", import.meta.url);
  await fs.mkdir(new URL(".", output), { recursive: true });
  await fs.writeFile(output, JSON.stringify(result, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
