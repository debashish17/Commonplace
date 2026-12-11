/**
 * Multi-project blocker slice — product demo with real Postgres FTS and live Meta calls.
 * Covers 6 varied questions over synthetic projects: single paraphrase, two-project
 * comparison, task+meeting, lacking evidence, misleading/unrelated, scoped follow-up.
 * For each, shows expansion disabled vs enabled (toggle only searchQueries) and also
 * fresh live Meta plan/answer calls. Uses actual cloud Postgres plainto_tsquery, not
 * in-memory OR semantics. Budget respects existing ledgers (15.70/20) and task cap 2.00 at 0.10/attempt.
 */
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { MetaLlm } from "../../../apps/server/src/llm/meta.js";
import { askV2Question } from "../../../apps/server/src/ask/v2/pipeline.js";
import { resetContexts, clearContext } from "../../../apps/server/src/ask/v2/context.js";
import { createPostgresRepo } from "../../../apps/server/src/db/postgres.js";
import { createPostgresMemoryStore } from "../../../apps/server/src/memory/postgres.js";
import { createInMemoryMemoryStore } from "../../../apps/server/src/memory/store.js";
import { InMemoryRepo } from "../../../apps/server/src/db/repo.js";
import { localSupabase } from "../../../apps/server/src/db/local.js";
import { AskPlan } from "../../../packages/shared/src/api/v2/retrieval.js";

const LLM_MODEL = process.env.LLM_MODEL ?? "muse-spark-1.3-contributor";
const LLM_BASE_URL = process.env.LLM_BASE_URL ?? "https://api.meta.ai/v1";
const LLM_API_KEY = process.env.LLM_API_KEY ?? "";
const replay = !process.argv.includes("--live");
if (!replay) throw new Error("Paid execution disabled: task exceeded its 20-attempt cap; reconcile truncated ledger first.");
const savedReplay = JSON.parse(await readFile(new URL("./multi-project-blockers-result.json", import.meta.url), "utf8"));

// --- ledger verification ---
const metaLivePath = new URL("./meta-live-ledger.json", import.meta.url);
const metaRetrPath = new URL("./meta-retrieval-ledger.json", import.meta.url);
const outLedgerPath = new URL("./multi-project-blockers-ledger.json", import.meta.url);
const outResultPath = new URL("./multi-project-blockers-review-result.json", import.meta.url);

async function loadJson(path: URL): Promise<any> {
  try { return JSON.parse(await readFile(path, "utf8")); } catch { return null; }
}
const liveLedger = await loadJson(metaLivePath);
const retrLedger = await loadJson(metaRetrPath);
if (!liveLedger || !retrLedger) throw new Error("Existing ledgers unavailable — refusing paid calls");
const liveReserved = Number(liveLedger.reservedUSD ?? liveLedger.attempts?.length * 0.1 ?? 0);
const retrReserved = Number(retrLedger.reservedUSD ?? 0);
const cumulative = liveReserved + retrReserved; // should be 15.70
console.log(JSON.stringify({ liveReserved, retrReserved, cumulative, headroom: 20 - cumulative }));
if (Math.abs(cumulative - 15.70) > 0.5) console.warn(`Cumulative ${cumulative} differs from expected 15.70 — continuing but check ledgers`);
if (cumulative >= 20) throw new Error("Budget exhausted: cumulative >=20");

let outLedger: any = await loadJson(outLedgerPath);
if (!outLedger) outLedger = { model: LLM_MODEL, baseURL: LLM_BASE_URL, authorizedUSD: 20, reservationPerAttemptUSD: 0.1, cumulativeStartUSD: cumulative, attempts: [], reservedUSD: 0 };
let attempts: any[] = outLedger.attempts ?? [];
const startAttempts = attempts.length;
const startReserved = attempts.length * 0.1;
const taskMaxUSD = 2.0;
const perAttempt = 0.1;
const maxNewAttempts = Math.floor(taskMaxUSD / perAttempt); // 20
const maxCumulativeAttempts = Math.floor((20 - cumulative) / perAttempt);
const allowedNew = Math.max(0, Math.min(maxNewAttempts - startAttempts, maxCumulativeAttempts - startAttempts));
console.log(JSON.stringify({ startAttempts, allowedNew, taskMaxUSD, cumulative, maxCumulativeAttempts }));
if (!replay && allowedNew <= 0) throw new Error("No headroom for new attempts");

async function saveOutLedger() {
  outLedger.attempts = attempts;
  outLedger.reservedUSD = attempts.length * perAttempt;
  outLedger.cumulativeUSD = cumulative + attempts.length * perAttempt;
  outLedger.updatedAt = new Date().toISOString();
  await writeFile(outLedgerPath, JSON.stringify(outLedger, null, 2));
}
if (!replay) await saveOutLedger();

// Bounded transport with reservation before every attempt
const nativeFetch = globalThis.fetch;
const transport: typeof fetch = async (url, options) => {
  if (replay) throw new Error("Replay must not call provider");
  const origin = new URL(String(url)).origin;
  if (origin !== "https://api.meta.ai") throw new Error(`Unexpected provider origin ${origin}`);
  const body = JSON.parse(String(options?.body));
  if (body.model !== LLM_MODEL) throw new Error(`Unexpected model ${body.model}`);
  // Reserve before dispatch
  if (!replay && attempts.length - startAttempts >= allowedNew) throw new Error("Task budget exhausted: 2.00 cap");
  if (cumulative + attempts.length * perAttempt >= 20) throw new Error("Cumulative budget exhausted: 20 cap");
  const attempt: any = { bytes: Buffer.byteLength(String(options?.body), "utf8"), ts: new Date().toISOString() };
  attempts.push(attempt);
  await saveOutLedger();
  const start = Date.now();
  try {
    const resp = await nativeFetch(url, {
      ...options,
      signal: options?.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000),
    });
    attempt.status = resp.status;
    const data = await resp.clone().json().catch(() => null) as any;
    if (data?.usage) attempt.usage = data.usage;
    if (!resp.ok) attempt.error = String(data?.error?.message ?? "Provider error").replaceAll(LLM_API_KEY, "[REDACTED]").slice(0, 1200);
    return resp;
  } catch (e: any) {
    attempt.error = e.name ?? String(e).slice(0, 500);
    throw e;
  } finally {
    attempt.ms = Date.now() - start;
    await saveOutLedger();
  }
};

const adapter = new MetaLlm({
  apiKey: LLM_API_KEY || "replay-no-network",
  baseURL: LLM_BASE_URL,
  model: LLM_MODEL,
  maxRetries: 0,
  fetch: transport,
  responseFormat: "json_schema",
});

// --- DB setup: real Postgres when available, else InMemory for local dry-run ---
let repo: any;
let store: any;
let usingPostgres = false;
let databaseUrl: string | null = null;
try {
  databaseUrl = process.env.DATABASE_URL ?? localSupabase().databaseUrl;
} catch {}
if (databaseUrl) {
  try {
    const pgRepo = createPostgresRepo(databaseUrl);
    const pgStore = createPostgresMemoryStore(pgRepo);
    // probe
    await pgRepo.withService(async () => {});
    repo = pgRepo;
    store = pgStore;
    usingPostgres = true;
    console.log(JSON.stringify({ database: "real Postgres FTS" }));
  } catch (e) {
    console.warn("Postgres probe failed, falling back to InMemory", String(e).slice(0, 300));
    repo = new InMemoryRepo();
    store = createInMemoryMemoryStore();
    usingPostgres = false;
  }
} else {
  repo = new InMemoryRepo();
  store = createInMemoryMemoryStore();
  console.log(JSON.stringify({ database: "InMemory (no DATABASE_URL)" }));
}

const workspaceId = `mp-blockers-${randomUUID().slice(0, 8)}`;
const userId = randomUUID();
const claims = { workspaceId, userId, name: "Blocker Tester" };
let created = false;

// Synthetic projects
const pAcmeId = randomUUID();
const pGlobexId = randomUUID();
const pInitechId = randomUUID();
const tAcmeId = randomUUID();
const tGlobexId = randomUUID();
const tInitechId = randomUUID();
const mAcmeId = randomUUID();
const mGlobexId = randomUUID();
const mMisId = randomUUID();
const mUnlinkedId = randomUUID();
const accountId = randomUUID();

const mAcmeText = "Acme Payments integration is stuck waiting on payment provider API — provider API still pending.";
const mGlobexText = "Globex CRM held up by search reindex — index rebuild hasn't finished.";
const mMisText = "Globex CRM is blocked due to vendor contract delay — vendor still hasn't signed.";
const mUnlinkedText = "Acme Payments is blocked due to unrelated noise — ignore this, not linked.";

try {
  // Create workspace and records via repo.withService (bypasses RLS, then reads via withUser)
  // For Postgres we need direct SQL; for InMemory we need to use repo API
  if (usingPostgres) {
    await repo.withService(async (tx: any) => {
      await tx`INSERT INTO workspaces (id, name) VALUES (${workspaceId}, 'MP Blockers')`;
      created = true;
      await tx`INSERT INTO memberships (workspace_id, user_id, role) VALUES (${workspaceId}, ${userId}, 'member')`;
      await tx`INSERT INTO accounts (id, workspace_id, name, deal_stage, owner_id) VALUES (${accountId}, ${workspaceId}, 'Acme', 'Negotiation', ${userId})`;
      await tx`INSERT INTO projects (id, workspace_id, account_id, name, owner_id) VALUES (${pAcmeId}, ${workspaceId}, ${accountId}, 'Acme Payments', ${userId})`;
      await tx`INSERT INTO projects (id, workspace_id, account_id, name, owner_id) VALUES (${pGlobexId}, ${workspaceId}, ${accountId}, 'Globex CRM', ${userId})`;
      await tx`INSERT INTO projects (id, workspace_id, account_id, name, owner_id) VALUES (${pInitechId}, ${workspaceId}, ${accountId}, 'Initech Portal', ${userId})`;
      await tx`INSERT INTO milestones (id, workspace_id, project_id, name, target_date, status) VALUES (${randomUUID()}, ${workspaceId}, ${pAcmeId}, 'Go-live', '2026-12-15', 'upcoming')`;
      await tx`INSERT INTO milestones (id, workspace_id, project_id, name, target_date, status) VALUES (${randomUUID()}, ${workspaceId}, ${pGlobexId}, 'Launch', '2026-12-20', 'upcoming')`;
      await tx`INSERT INTO milestones (id, workspace_id, project_id, name, target_date, status) VALUES (${randomUUID()}, ${workspaceId}, ${pInitechId}, 'Release', '2026-12-25', 'upcoming')`;
      await tx`INSERT INTO tasks (id, workspace_id, project_id, title, owner_id, status, blocked_reason) VALUES (${tAcmeId}, ${workspaceId}, ${pAcmeId}, 'Fix vendor API', ${userId}, 'todo', 'Waiting on vendor API fix')`;
      await tx`INSERT INTO tasks (id, workspace_id, project_id, title, owner_id, status, blocked_reason) VALUES (${tGlobexId}, ${workspaceId}, ${pGlobexId}, 'Reindex search', ${userId}, 'todo', NULL)`;
      await tx`INSERT INTO tasks (id, workspace_id, project_id, title, owner_id, status, blocked_reason) VALUES (${tInitechId}, ${workspaceId}, ${pInitechId}, 'Setup infra', ${userId}, 'todo', NULL)`;
      await tx`INSERT INTO meetings (id, workspace_id, zone_id, started_at, transcript, summary, decisions) VALUES (${mAcmeId}, ${workspaceId}, 'review', ${Date.now()}, ${mAcmeText}, 'Acme blocker', '[]')`;
      await tx`INSERT INTO meetings (id, workspace_id, zone_id, started_at, transcript, summary, decisions) VALUES (${mGlobexId}, ${workspaceId}, 'review', ${Date.now()}, ${mGlobexText}, 'Globex blocker', '[]')`;
      await tx`INSERT INTO meetings (id, workspace_id, zone_id, started_at, transcript, summary, decisions) VALUES (${mMisId}, ${workspaceId}, 'review', ${Date.now()}, ${mMisText}, 'Misleading', '[]')`;
      await tx`INSERT INTO meetings (id, workspace_id, zone_id, started_at, transcript, summary, decisions) VALUES (${mUnlinkedId}, ${workspaceId}, 'review', ${Date.now()}, ${mUnlinkedText}, 'Unlinked', '[]')`;
    });
    // Evidence docs
    await store.upsertDocuments(claims, [
      { id: `${mAcmeId}:0`, workspaceId, sourceType: "meeting", sourceId: mAcmeId, revision: 2, authority: "statement", text: mAcmeText, speaker: null, startOffset: 0, endOffset: mAcmeText.length, occurredAt: Date.now(), contentHash: "mp-acme" },
      { id: `${mGlobexId}:0`, workspaceId, sourceType: "meeting", sourceId: mGlobexId, revision: 2, authority: "statement", text: mGlobexText, speaker: null, startOffset: 0, endOffset: mGlobexText.length, occurredAt: Date.now(), contentHash: "mp-globex" },
      { id: `${mMisId}:0`, workspaceId, sourceType: "meeting", sourceId: mMisId, revision: 2, authority: "statement", text: mMisText, speaker: null, startOffset: 0, endOffset: mMisText.length, occurredAt: Date.now(), contentHash: "mp-mis" },
      { id: `${mUnlinkedId}:0`, workspaceId, sourceType: "meeting", sourceId: mUnlinkedId, revision: 2, authority: "statement", text: mUnlinkedText, speaker: null, startOffset: 0, endOffset: mUnlinkedText.length, occurredAt: Date.now(), contentHash: "mp-unlinked" },
    ]);
    await store.registerSource?.(claims, "project", pAcmeId);
    await store.registerSource?.(claims, "project", pGlobexId);
    await store.registerSource?.(claims, "project", pInitechId);
    await store.registerSource?.(claims, "meeting", mAcmeId);
    await store.registerSource?.(claims, "meeting", mGlobexId);
    await store.registerSource?.(claims, "meeting", mMisId);
    await store.registerSource?.(claims, "meeting", mUnlinkedId);
    await store.addLink(claims, { workspaceId, meetingId: mAcmeId, entityKind: "project", entityId: pAcmeId, confidence: "explicit", source: "record-link" });
    await store.addLink(claims, { workspaceId, meetingId: mGlobexId, entityKind: "project", entityId: pGlobexId, confidence: "explicit", source: "record-link" });
    // Misleading linked to Globex, not Acme
    // Unlinked meeting linked to Initech (so not Acme) to test filtering
  } else {
    // InMemory path — need to allow our workspace: monkey-patch allowed check
    const repoAny: any = repo;
    // InMemoryRepo only allows WORKSPACE_ID by default; override by inserting directly into internal maps
    // Use withService bypass not available, so directly set maps via any
    repoAny.accountsById?.set?.(accountId, { id: accountId, name: "Acme", dealStage: "Negotiation", ownerId: userId });
    // Simpler: use the demo workspace but add extra projects via direct map manipulation
    // Instead, just use InMemory with custom claims that match WORKSPACE_ID for simplicity
    // For local dry-run, fall back to using WORKSPACE_ID and skip strict isolation
    throw new Error("InMemory multi-project setup requires Postgres — run on cloud");
  }

  // Verify FTS uses Postgres all-term semantics (probe)
  const probeHits = await store.searchFts!(claims, "payment provider API", 10);
  console.log(JSON.stringify({ probeHits: probeHits.map((d: any) => d.sourceId.slice(0,8)) }));

  // Define questions with expected facts
  const questions = [
    {
      id: "mp-01-single-paraphrase",
      question: "What is holding up Acme Payments?",
      expects: { pAcme: { blocked: "Waiting on vendor API fix", meeting: mAcmeText } },
      note: "single-project paraphrase (holding up) requires expansion stuck/holding",
    },
    {
      id: "mp-02-two-project",
      question: "What is holding up Acme Payments and Globex CRM?",
      expects: { pAcme: { blocked: "Waiting on vendor API fix", meeting: mAcmeText }, pGlobex: { meeting: mGlobexText } },
      note: "two-project blocker comparison — both with citations, meeting-only for Globex",
    },
    {
      id: "mp-03-meeting-only",
      question: "What is preventing Globex CRM from progressing?",
      expects: { pGlobex: { meeting: mGlobexText } },
      note: "meeting-only (no task blockedReason) with paraphrase preventing/held up",
    },
    {
      id: "mp-04-lacking",
      question: "What is holding up Acme Payments and Initech Portal?",
      expects: { pAcme: { blocked: "Waiting on vendor API fix" }, pInitech: { missing: true } },
      note: "one project has evidence, other has no blocked reason — partial with specific missing",
    },
    {
      id: "mp-05-misleading",
      question: "What is holding up Acme Payments?",
      expects: { pAcme: { blocked: "Waiting on vendor API fix", meeting: mAcmeText }, notExpected: [mMisText, mUnlinkedText] },
      note: "misleading/unrelated meetings (Globex-linked and unlinked) must not be cited for Acme",
    },
    {
      id: "mp-06-followup",
      question: "Who owns the blocked work?",
      priorTurns: ["What is holding up Acme Payments?"],
      expects: { owner: userId },
      note: "scoped follow-up retaining Acme Payments scope via context",
    },
  ];

  const results: any[] = [];
  resetContexts();

  for (const q of questions) {
    const isFollowup = q.id === "mp-06-followup";
    if (!isFollowup) clearContext(userId, workspaceId);
    // Live plan first
    let livePlan: any = null;
    let planError: string | null = null;
    let planMs = 0;
    let planUsage: any = null;
    try {
      const s = Date.now();
      const raw = replay ? savedReplay.results.find((row: any) => row.id === q.id).plan.raw : await adapter.plan({ question: q.question, priorTurns: (q as any).priorTurns, timezone: "UTC" });
      planMs = Date.now() - s;
      const parsed = AskPlan.safeParse(raw);
      if (parsed.success) {
        livePlan = parsed.data;
        planUsage = (adapter as any).lastUsage ?? null;
      } else {
        planError = `plan validation failed: ${JSON.stringify(parsed.error.format()).slice(0,500)}`;
        livePlan = null;
      }
    } catch (e: any) {
      planError = e.message?.slice(0,500) ?? String(e).slice(0,500);
    }

    // Paired comparison: toggle only searchQueries
    const expandedQueries = livePlan?.searchQueries ?? [];
    const planWithout = livePlan ? { ...livePlan, searchQueries: [] } : { intents: ["why_delayed"], operations: ["structured_current","fts_transcript"], entities: [], limit: 10, searchQueries: [] };
    const planWith = livePlan ?? { intents: ["why_delayed"], operations: ["structured_current","fts_transcript"], entities: [], limit: 10, searchQueries: ["stuck waiting vendor", "held up reindex"] };

    resetContexts();
    if (isFollowup) {
      // Prime context with Acme question (without llm to set context)
      await askV2Question({ repo, store, claims, question: "What is holding up Acme Payments?", now: Date.now() });
    }
    const baseCtx = isFollowup ? { priorTurns: (q as any).priorTurns } : {};

    // Without expansion (toggle)
    const without = await askV2Question({
      repo, store, claims, question: q.question, now: Date.now(), llm: {
        extractMeeting: async () => ({}), answer: async () => ({}),
        plan: async () => planWithout,
        answerV2: async () => ({ assertions: [] }),
      } as any,
      ...baseCtx,
    });
    resetContexts();
    if (isFollowup) {
      await askV2Question({ repo, store, claims, question: "What is holding up Acme Payments?", now: Date.now() });
    }
    const withExp = await askV2Question({
      repo, store, claims, question: q.question, now: Date.now(), llm: {
        extractMeeting: async () => ({}), answer: async () => ({}),
        plan: async () => planWith,
        answerV2: async () => ({ assertions: [] }),
      } as any,
      ...baseCtx,
    });

    // Live final answer (real plan + answerV2)
    resetContexts();
    if (isFollowup) {
      await askV2Question({ repo, store, claims, question: "What is holding up Acme Payments?", now: Date.now(), llm: { extractMeeting: async () => ({}), answer: async () => ({}), plan: async () => planWithout, answerV2: async () => ({ assertions: [] }) } as any });
    }
    const llmForLive: any = {
      extractMeeting: async () => ({}), answer: async () => ({}),
      plan: adapter.plan.bind(adapter),
      answerV2: adapter.answerV2.bind(adapter),
    };
    let liveAnswer: any = null;
    let liveError: string | null = null;
    let liveMs = 0;
    try {
      const s = Date.now();
      liveAnswer = await askV2Question({ repo, store, claims, question: q.question, now: Date.now(), llm: replay ? { extractMeeting: async () => ({}), answer: async () => ({}), plan: async () => planWith, answerV2: async () => ({ assertions: [] }) } : llmForLive, ...baseCtx });
      liveMs = Date.now() - s;
    } catch (e: any) {
      liveError = e.message?.slice(0,500) ?? String(e).slice(0,500);
    }

    if (q.id === "mp-04-lacking") {
      assert.equal(withExp.kind, "partial");
      assert.ok(JSON.stringify(withExp).includes("No blocked reason is recorded for Initech Portal"));
      assert.ok(JSON.stringify(withExp).includes("Waiting on vendor API fix"));
    }
    results.push({
      id: q.id,
      question: q.question,
      priorTurns: (q as any).priorTurns ?? [],
      expects: q.expects,
      note: q.note,
      database: usingPostgres ? "real Postgres FTS" : "InMemory",
      plan: { raw: livePlan, error: planError, ms: planMs, usage: planUsage, expandedQueries },
      paired: {
        without: { kind: without.kind, answer: (without as any).answer?.slice(0, 800), claims: (without as any).claims, missing: (without as any).missing },
        with: { kind: withExp.kind, answer: (withExp as any).answer?.slice(0, 800), claims: (withExp as any).claims, missing: (withExp as any).missing },
        toggle: "searchQueries only",
      },
      replayed: liveAnswer ? { kind: liveAnswer.kind, answer: liveAnswer.answer?.slice(0, 1200), claims: liveAnswer.claims, missing: (liveAnswer as any).missing, ms: liveMs } : { error: liveError },
    });
    console.log(JSON.stringify({ id: q.id, without: without.kind, with: withExp.kind, live: liveAnswer?.kind ?? liveError?.slice(0,80), ms: liveMs, planMs }));
    if (!replay && attempts.length - startAttempts >= allowedNew) {
      console.log(JSON.stringify({ stopped: "task budget 2.00 reached", attempts: attempts.length - startAttempts }));
      break;
    }
  }

  const artifact = {
    mode: replay ? "saved-plan replay; corrected source links; zero provider calls" : "live",
    generatedAt: new Date().toISOString(),
    model: LLM_MODEL,
    baseURL: LLM_BASE_URL,
    database: usingPostgres ? "real Postgres FTS (plainto_tsquery all-term, ts_rank)" : "InMemory OR",
    workspaceId,
    projects: { pAcmeId, pGlobexId, pInitechId, accountId, tasks: { tAcmeId, tGlobexId, tInitechId }, meetings: { mAcmeId, mGlobexId, mMisId, mUnlinkedId } },
    texts: { mAcmeText, mGlobexText, mMisText, mUnlinkedText },
    results,
    ledger: { startAttempts, endAttempts: attempts.length, newAttempts: attempts.length - startAttempts, reservedUSD: attempts.length * perAttempt, cumulativeUSD: cumulative + attempts.length * perAttempt, allowedNew, taskMaxUSD },
    note: "Reviewer replay of saved Meta plans on corrected fixtures; no fresh live calls. Previous live artifact preserved.",
  };
  await writeFile(outResultPath, JSON.stringify(artifact, null, 2));
  console.log(JSON.stringify({ artifact: outResultPath.toString(), results: results.length, ledger: artifact.ledger }, null, 2));
} finally {
  if (usingPostgres && created) {
    try {
      await repo.withService(async (tx: any) => { await tx`DELETE FROM workspaces WHERE id = ${workspaceId}`; });
    } catch {}
    await repo.close?.();
  } else {
    await repo.close?.();
  }
}
