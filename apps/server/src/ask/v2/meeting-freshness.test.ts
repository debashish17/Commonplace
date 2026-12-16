import { describe, expect, it } from "vitest";
import { WORKSPACE_ID, DEMO_PROJECT, type AuthClaims, type Milestone, type Project, type Task } from "@office/shared";
import { InMemoryRepo } from "../../db/repo.js";
import { createInMemoryMemoryStore, type MemoryStore } from "../../memory/store.js";
import type { MemoryDocument } from "../../memory/documents.js";
import { askV2Question } from "./pipeline.js";
import { resetContexts } from "./context.js";

/**
 * Phase 4A.3 meeting freshness (docs/v2/PHASE_4_MEETING_FRESHNESS.md):
 * a current blocker question must surface distinct recent linked meeting
 * statements with their own citations. Repeated chunks of older meetings
 * (including the speaker-prefixed summary duplicate chunk) must not crowd
 * them out of the per-project bucket or the rendered statement claims.
 * Stronger relevance tiers (content-query hits before project-name
 * fallback hits) and explicit historical (as-of) ordering are preserved.
 *
 * Local harness only (InMemoryRepo + InMemoryMemoryStore). The store's
 * searchFts is wrapped to return id-ascending order — the pre-fix
 * Postgres equal-rank tie-break — so these tests pin the pipeline-side
 * freshness/diversity behaviour independently of store ordering. The
 * Postgres recency tie-break itself is exercised against the isolated
 * cloud database in the phase report's probe.
 */

const CLAIMS: AuthClaims = { userId: "maya", name: "Maya", workspaceId: WORKSPACE_ID };
const T0 = 1_700_000_000_000;
// Ids sort old meetings first, recent meetings last (pre-fix tie-break).
const M_OLD_A = "a1000000-0000-4000-8000-000000000001";
const M_OLD_B = "a2000000-0000-4000-8000-000000000002";
const M_RECENT_A = "c3000000-0000-4000-8000-000000000003";
const M_RECENT_B = "d4000000-0000-4000-8000-000000000004";
const GLOBEX_ID = "ac0e0103-0103-4003-8003-000000000103";
const M_GLOBEX_OLD = "a5100000-0000-4000-8000-000000000005";
const M_GLOBEX_RECENT = "e6000000-0000-4000-8000-000000000006";

interface ChunkSpec { text: string; occurredAt: number }

async function addMeeting(
  store: MemoryStore,
  meetingId: string,
  projectId: string,
  chunks: ChunkSpec[],
): Promise<void> {
  await store.registerSource!(CLAIMS, "meeting", meetingId);
  await store.registerSource!(CLAIMS, "project", projectId);
  await store.upsertDocuments(CLAIMS, chunks.map((c, i) => ({
    id: `${meetingId}:${i}`,
    workspaceId: WORKSPACE_ID,
    sourceType: "meeting" as const,
    sourceId: meetingId,
    revision: 1,
    authority: "statement" as const,
    text: c.text,
    speaker: null,
    startOffset: 0,
    endOffset: c.text.length,
    occurredAt: c.occurredAt,
    contentHash: `${meetingId}:${i}`,
  })));
  await store.addLink!(CLAIMS, {
    workspaceId: WORKSPACE_ID, meetingId, entityKind: "project", entityId: projectId,
    confidence: "explicit", source: "validated-context",
  });
}

/** Wrap searchFts so equal-relevance hits arrive id-ascending (old order). */
function withIdOrder(store: MemoryStore): MemoryStore {
  const search = store.searchFts!.bind(store);
  store.searchFts = async (actor: AuthClaims, query: string, limit: number): Promise<MemoryDocument[]> =>
    (await search(actor, query, limit)).sort((a, b) => (a.id < b.id ? -1 : 1));
  return store;
}

const blockedLine = (subject: string, marker: string): string =>
  `The Acme Payments Integration ${subject} is blocked because the vendor file ${marker} is missing and the release stays blocked.`;

async function setupCrowded(): Promise<{ repo: InMemoryRepo; store: MemoryStore }> {
  resetContexts();
  const repo = new InMemoryRepo();
  const store = withIdOrder(createInMemoryMemoryStore());
  const oldA = [0, 1, 2, 3].map((i) => blockedLine(`invoice reconciliation ${i}`, `OLDALPHA${i}`));
  await addMeeting(store, M_OLD_A, DEMO_PROJECT.id, [
    ...oldA.map((text) => ({ text, occurredAt: T0 })),
    // Summary duplicate chunk: same line-1 body with the speaker prefix the
    // transcript chunker strips (segmentMeeting appends the raw summary).
    { text: `Maya: ${oldA[0]!}`, occurredAt: T0 },
  ]);
  await addMeeting(store, M_OLD_B, DEMO_PROJECT.id,
    [0, 1, 2, 3].map((i) => ({ text: blockedLine(`bank feed mapping ${i}`, `OLDBRAVO${i}`), occurredAt: T0 + 1_000 })));
  const recentAText = blockedLine("listing rehearsal", "RECENTALPHA");
  await addMeeting(store, M_RECENT_A, DEMO_PROJECT.id, [
    { text: recentAText, occurredAt: T0 + 2_000 },
    { text: `Maya: ${recentAText}`, occurredAt: T0 + 2_000 },
  ]);
  await addMeeting(store, M_RECENT_B, DEMO_PROJECT.id, [
    { text: "The Acme Payments Integration webhook signature validation is blocked: it depends on a vendor fix and their support said it will not land before the twentieth.", occurredAt: T0 + 3_000 },
    { text: "Arjun agreed to take over the blocked webhook task so the customer side can focus on the Acme onboarding guide this week instead.", occurredAt: T0 + 3_000 },
  ]);
  return { repo, store };
}

function stubLlm() {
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
    answerV2: async () => ({ assertions: [] }),
  } as never;
}

function statementClaims(result: Awaited<ReturnType<typeof askV2Question>>) {
  if (result.kind === "abstained" || result.kind === "clarification") return [];
  return result.claims.filter((c) => /Meeting statement:/.test(c.text));
}

function citedMeetingIds(claims: ReturnType<typeof statementClaims>): string[] {
  return claims.flatMap((c) => c.evidence.filter((e) => e.sourceType === "meeting").map((e) => e.sourceId));
}

describe("meeting freshness for current blocker questions", () => {
  it("surfaces both distinct recent meetings ahead of older repeated chunks", async () => {
    const { repo, store } = await setupCrowded();
    const result = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "Why is the Acme Payments Integration blocked?",
      llm: stubLlm(),
    });
    expect(result.kind).not.toBe("abstained");
    const claims = statementClaims(result);
    const cited = citedMeetingIds(claims);
    // Both recent meetings surface with their own citations, newest first.
    expect(cited.slice(0, 2)).toEqual([M_RECENT_B, M_RECENT_A]);
    // Exactly one rendered claim carries the recent marker: the
    // speaker-prefixed summary duplicate does not render twice.
    const recentAClaims = claims.filter((c) => c.text.includes("RECENTALPHA"));
    expect(recentAClaims).toHaveLength(1);
    expect(new Set(claims.map((c) => c.text)).size).toBe(claims.length);
    // Citation fields stay exact for the recent statement.
    const ref = recentAClaims[0]!.evidence.find((e) => e.sourceType === "meeting")!;
    expect(ref).toMatchObject({ sourceId: M_RECENT_A, revision: 1, authority: "statement" });
    expect(ref.excerpt).toContain("RECENTALPHA");
    expect(ref.excerpt).not.toContain("Maya:");
  });

  it("keeps stronger content-tier evidence ahead of newer fallback-only evidence", async () => {
    resetContexts();
    const repo = new InMemoryRepo();
    const store = withIdOrder(createInMemoryMemoryStore());
    const oldText = blockedLine("invoice reconciliation", "STRONGOLD");
    await addMeeting(store, M_OLD_A, DEMO_PROJECT.id, [{ text: oldText, occurredAt: T0 }]);
    // Newer, but only reachable via the project-name fallback queries and
    // the blocker's lexical gate ("waiting"): no content-query term.
    const fallbackText = "Acme Payments Integration team update: we are waiting on the vendor schedule for the next step.";
    await addMeeting(store, M_RECENT_A, DEMO_PROJECT.id, [{ text: fallbackText, occurredAt: T0 + 5_000 }]);
    const result = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "Why is the Acme Payments Integration blocked?",
      llm: stubLlm(),
    });
    const claims = statementClaims(result);
    expect(claims.map((c) => c.text)).toContain(`Meeting statement: ${fallbackText}`);
    const strongIdx = claims.findIndex((c) => c.text.includes("STRONGOLD"));
    const fallbackIdx = claims.findIndex((c) => c.text.includes(fallbackText));
    expect(strongIdx).toBeGreaterThanOrEqual(0);
    expect(fallbackIdx).toBeGreaterThan(strongIdx);
  });

  it("preserves retrieval order for an explicit historical (as-of) question", async () => {
    // Single-chunk meetings keep every statement claim lexically grounded
    // (validateClaims resolves a meeting's values from its collected
    // chunks), so the admitted order is directly observable in claims.
    resetContexts();
    const repo = new InMemoryRepo();
    const store = withIdOrder(createInMemoryMemoryStore());
    const M_OLD_C = "a3000000-0000-4000-8000-000000000007";
    await addMeeting(store, M_OLD_A, DEMO_PROJECT.id,
      [{ text: blockedLine("invoice reconciliation", "HISTOLDALPHA"), occurredAt: T0 }]);
    await addMeeting(store, M_OLD_B, DEMO_PROJECT.id,
      [{ text: blockedLine("bank feed mapping", "HISTOLDBRAVO"), occurredAt: T0 + 1_000 }]);
    await addMeeting(store, M_OLD_C, DEMO_PROJECT.id,
      [{ text: blockedLine("statement import", "HISTOLDCHARLIE"), occurredAt: T0 + 2_000 }]);
    await addMeeting(store, M_RECENT_A, DEMO_PROJECT.id,
      [{ text: blockedLine("listing rehearsal", "HISTRECENT"), occurredAt: T0 + 3_000 }]);
    const result = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "Why was the Acme Payments Integration blocked as of 2026-01-01?",
      llm: stubLlm(),
    });
    expect(result.kind).not.toBe("abstained");
    const claims = statementClaims(result);
    // No freshness reordering on the historical path: the statement claims
    // are the first admitted, in admission (id) order, and the newer
    // meeting does not displace them.
    expect(citedMeetingIds(claims)).toEqual([M_OLD_A, M_OLD_B, M_OLD_C]);
  });

  it("preserves per-project coverage: each project surfaces its own recent statement", async () => {
    resetContexts();
    const repo = new InMemoryRepo();
    interface RepoMaps {
      projectsById: Map<string, Project>;
      milestonesById: Map<string, Milestone>;
      tasksById: Map<string, Task>;
    }
    const maps = repo as unknown as RepoMaps;
    maps.projectsById.set(GLOBEX_ID, { id: GLOBEX_ID, accountId: DEMO_PROJECT.accountId, name: "Globex CRM", ownerId: "maya" });
    maps.milestonesById.set("ac0e0104-0104-4004-8004-000000000104", { id: "ac0e0104-0104-4004-8004-000000000104", projectId: GLOBEX_ID, name: "Launch", targetDate: "2026-12-20", status: "upcoming", sourceMeetingId: null });
    maps.tasksById.set("ac0e0111-0111-4011-8011-000000000111", { id: "ac0e0111-0111-4011-8011-000000000111", projectId: GLOBEX_ID, accountId: null, title: "Reindex search", ownerId: "maya", dueDate: null, status: "todo", blockedReason: null, sourceMeetingId: null });
    const store = withIdOrder(createInMemoryMemoryStore());
    await addMeeting(store, M_OLD_A, DEMO_PROJECT.id,
      [0, 1, 2].map((i) => ({ text: blockedLine(`invoice reconciliation ${i}`, `OLDALPHA${i}`), occurredAt: T0 })));
    await addMeeting(store, M_RECENT_A, DEMO_PROJECT.id,
      [{ text: blockedLine("listing rehearsal", "RECENTALPHA"), occurredAt: T0 + 2_000 }]);
    const globexLine = (marker: string): string =>
      `Globex CRM search reindex is blocked because the rebuilt index ${marker} is missing and the release stays blocked.`;
    await addMeeting(store, M_GLOBEX_OLD, GLOBEX_ID,
      [0, 1, 2].map((i) => ({ text: globexLine(`GLOBEXOLD${i}`), occurredAt: T0 })));
    await addMeeting(store, M_GLOBEX_RECENT, GLOBEX_ID,
      [{ text: globexLine("GLOBEXRECENT"), occurredAt: T0 + 2_000 }]);

    const result = await askV2Question({
      repo, store, claims: CLAIMS,
      question: "What is holding up Acme Payments Integration and Globex CRM?",
      llm: stubLlm(),
    });
    expect(result.kind).not.toBe("abstained");
    if (result.kind === "abstained" || result.kind === "clarification") return;
    const answer = result.answer;
    expect(answer).toContain("RECENTALPHA");
    expect(answer).toContain("GLOBEXRECENT");
    const cited = new Set(result.claims.flatMap((c) => c.evidence.map((e) => e.sourceId)));
    expect(cited.has(M_RECENT_A)).toBe(true);
    expect(cited.has(M_GLOBEX_RECENT)).toBe(true);
  });
});

describe("in-memory FTS freshness tie-break", () => {
  it("orders equal-score hits newest first but keeps stronger scores first", async () => {
    const store = createInMemoryMemoryStore();
    const claims: AuthClaims = { userId: "maya", name: "Maya", workspaceId: "ws-fresh" };
    const olderStrong = "f1000000-0000-4000-8000-000000000001";
    const newerWeak = "f2000000-0000-4000-8000-000000000002";
    for (const [id, text, occurredAt] of [
      [olderStrong, "the vendor slot is blocked and missing", T0],
      [newerWeak, "the vendor slot is blocked", T0 + 5_000],
    ] as const) {
      await store.registerSource!(claims, "meeting", id);
      await store.upsertDocuments(claims, [{
        id: `${id}:0`, workspaceId: claims.workspaceId, sourceType: "meeting", sourceId: id,
        revision: 1, authority: "statement", text, speaker: null,
        startOffset: 0, endOffset: text.length, occurredAt, contentHash: id,
      }]);
    }
    // Equal score (single term): newest first despite the older id sorting
    // later / earlier either way.
    const single = await store.searchFts!(claims, "blocked", 10);
    expect(single.map((d) => d.sourceId)).toEqual([newerWeak, olderStrong]);
    // Stronger score (both terms) beats recency.
    const multi = await store.searchFts!(claims, "blocked missing", 10);
    expect(multi.map((d) => d.sourceId)).toEqual([olderStrong, newerWeak]);
  });
});
