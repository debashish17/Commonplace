/**
 * Ember 1.1 product smoke (PHASE_2_EMBER_SERVER): exercises the REAL
 * `createLlm` factory -> Ask V2 pipeline path and meeting extraction with
 * `muse-ember-1.1` over the Responses API, on synthetic in-memory records.
 *
 * Offline by default (no network, no artifact write):
 *   node --env-file=.env.local ./apps/server/node_modules/tsx/dist/cli.mjs docs/benchmarks/v2/ember-smoke.ts
 *
 * Live (explicit, Ember only, hard caps enforced before dispatch):
 *   node --env-file=.env.local ./apps/server/node_modules/tsx/dist/cli.mjs docs/benchmarks/v2/ember-smoke.ts --live
 *   ... --live --ask-only   (skip the extraction stage)
 *
 * Caps per run: at most 6 transport attempts (retries included; this
 * repair task's total budget), 30s per attempt (adapter timeout), max 4000
 * output tokens per attempt. The counting fetch refuses dispatch beyond
 * the cap and stops after the first provider HTTP failure; every dispatch
 * is appended to the run's journal BEFORE transport (awaited), so attempts
 * survive a process crash. The artifact is written even when a stage
 * fails. Generated plans and executed FTS queries are captured in the
 * artifact's diagnostics for review.
 * No Spark/Bedrock fallback; a non-Ember LLM_MODEL is refused. Historical
 * Spark ledgers are never read or rewritten here.
 * Result artifact: docs/benchmarks/v2/ember-retrieval-repair-<stamp>.json
 * (new timestamped file per run; prior artifacts are never overwritten).
 * Dispatch journal: docs/benchmarks/v2/ember-retrieval-repair-attempts-<stamp>.jsonl.
 */
import { writeFile, appendFile } from "node:fs/promises";
import { WORKSPACE_ID, type AuthClaims, type Milestone, type Project, type Task } from "../../../packages/shared/src/index.js";
import { DEMO_PROJECT } from "../../../packages/shared/src/demo/index.js";
import { ExtractionResult } from "../../../packages/shared/src/api/index.js";
import { createLlm } from "../../../apps/server/src/llm/factory.js";
import { MetaLlm, type MetaReasoningEffort } from "../../../apps/server/src/llm/meta.js";
import { askV2Question } from "../../../apps/server/src/ask/v2/pipeline.js";
import { resetContexts } from "../../../apps/server/src/ask/v2/context.js";
import { InMemoryRepo } from "../../../apps/server/src/db/repo.js";
import { createInMemoryMemoryStore, type MemoryStore } from "../../../apps/server/src/memory/store.js";
import type { MemoryDocument } from "../../../apps/server/src/memory/documents.js";

const MODEL = "muse-ember-1.1";
const MAX_ATTEMPTS = 6;
const TIMEOUT_MS = 30_000;
const MAX_OUTPUT_TOKENS = 4000;
const RUN_STAMP = new Date().toISOString().replace(/[:.]/g, "-");
const OUT_FILENAME = `ember-retrieval-repair-${RUN_STAMP}.json`;
const OUT_PATH = new URL(`./${OUT_FILENAME}`, import.meta.url);
const JOURNAL_PATH = new URL(`./ember-retrieval-repair-attempts-${RUN_STAMP}.jsonl`, import.meta.url);
const live = process.argv.includes("--live");
const askOnly = process.argv.includes("--ask-only");

if (!live) {
  console.log(
    JSON.stringify({
      mode: "offline",
      note: "No network calls made. Re-run with --live (and .env.local) for the bounded Ember smoke.",
      caps: { maxTransportAttempts: MAX_ATTEMPTS, timeoutMsPerAttempt: TIMEOUT_MS, maxOutputTokensPerAttempt: MAX_OUTPUT_TOKENS },
      model: MODEL,
    }),
  );
  process.exit(0);
}

const apiKey = process.env.LLM_API_KEY ?? "";
const model = process.env.LLM_MODEL ?? "";
const baseURL = process.env.LLM_BASE_URL ?? "https://api.meta.ai/v1";
if (!apiKey) throw new Error("ember smoke: LLM_API_KEY is required with --live");
if (model !== MODEL) {
  throw new Error(`ember smoke: refusing non-Ember LLM_MODEL (${model || "<unset>"}); no model substitution`);
}
const reasoningEffort = (process.env.LLM_REASONING_EFFORT as MetaReasoningEffort | undefined) || "max";
if (!["none", "minimal", "low", "medium", "high", "xhigh", "max"].includes(reasoningEffort)) {
  throw new Error("ember smoke: LLM_REASONING_EFFORT is not a supported effort value");
}

// --- Bounded counting transport: cap checked BEFORE dispatch; fail-fast after first HTTP error.
interface AttemptLog {
  n: number;
  url: string;
  status: number | null;
  payloadStatus: string | null;
  ok: boolean;
  ms: number;
  usage: { inputTokens: number; outputTokens: number; reasoningTokens: number } | null;
  errorCode: string | null;
  errorMessage: string | null;
}
const attempts: AttemptLog[] = [];
let providerFailed = false;
const nativeFetch = globalThis.fetch;
const countingFetch: typeof fetch = async (url, init) => {
  const n = attempts.length + 1;
  const urlStr = String(url);
  if (providerFailed) throw new Error("ember smoke: stopped after first provider failure");
  if (n > MAX_ATTEMPTS) throw new Error(`ember smoke: attempt budget exhausted (${MAX_ATTEMPTS})`);
  const parsedUrl = new URL(urlStr);
  if (parsedUrl.origin !== "https://api.meta.ai" || !parsedUrl.pathname.endsWith("/responses")) {
    throw new Error(`ember smoke: unexpected endpoint ${parsedUrl.origin}${parsedUrl.pathname}`);
  }
  const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
  if (body["model"] !== MODEL) throw new Error(`ember smoke: unexpected model ${String(body["model"])}`);
  const maxOut = body["max_output_tokens"];
  if (typeof maxOut === "number" && maxOut > MAX_OUTPUT_TOKENS) {
    throw new Error(`ember smoke: max_output_tokens ${maxOut} exceeds cap ${MAX_OUTPUT_TOKENS}`);
  }
  const started = Date.now();
  // Append-only dispatch journal, written BEFORE transport (awaited) so a
  // crash mid-flight cannot lose the attempt record. New file per run.
  await appendFile(JOURNAL_PATH, JSON.stringify({ dispatchedAt: new Date().toISOString(), model: MODEL, n, maxOutputTokens: maxOut }) + "\n");
  let response: Response;
  try {
    response = await nativeFetch(url, init);
  } catch (error) {
    attempts.push({
      n, url: urlStr, status: null, payloadStatus: null, ok: false, ms: Date.now() - started,
      usage: null, errorCode: null,
      errorMessage: error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 300) : "network error",
    });
    throw error;
  }
  let usage: AttemptLog["usage"] = null;
  let errorCode: string | null = null;
  let errorMessage: string | null = null;
  let payloadStatus: string | null = null;
  try {
    const payload = JSON.parse(await response.clone().text()) as Record<string, unknown>;
    payloadStatus = typeof payload["status"] === "string" ? payload["status"] : null;
    const u = payload["usage"] as Record<string, unknown> | undefined;
    if (u) {
      const details = u["output_tokens_details"] as Record<string, unknown> | undefined;
      usage = {
        inputTokens: Number(u["input_tokens"] ?? 0),
        outputTokens: Number(u["output_tokens"] ?? 0),
        reasoningTokens: Number(details?.["reasoning_tokens"] ?? 0),
      };
    }
    const err = payload["error"] as Record<string, unknown> | undefined;
    if (err) {
      errorCode = typeof err["code"] === "string" ? err["code"] : null;
      errorMessage = typeof err["message"] === "string" ? err["message"].slice(0, 300) : null;
    }
  } catch {
    // Non-JSON body: status/ok still recorded below.
  }
  attempts.push({
    n, url: urlStr, status: response.status, payloadStatus, ok: response.ok,
    ms: Date.now() - started, usage, errorCode, errorMessage,
  });
  if (!response.ok) providerFailed = true;
  return response;
};

function makeClient(effort: MetaReasoningEffort): MetaLlm {
  return createLlm({
    apiKey,
    baseURL,
    model: MODEL,
    transport: "responses",
    reasoningEffort: effort,
    temperature: 1,
    topP: 1,
    timeoutMs: TIMEOUT_MS,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    maxRetries: 1,
    fetch: countingFetch,
  }) as MetaLlm;
}
const llm = makeClient(reasoningEffort);

// --- Diagnostics: capture every generated plan verbatim (the pipeline
// calls llm.plan internally; wrap it here without changing behaviour).
const planCaptures: { question: string; plan: unknown }[] = [];
const originalPlan = llm.plan.bind(llm);
llm.plan = async (input) => {
  const raw = await originalPlan(input);
  planCaptures.push({ question: input.question, plan: raw });
  return raw;
};

// --- Diagnostics: record executed FTS queries and their hits per stage.
interface FtsDiagnostic { stage: string; query: string; hits: { sourceId: string; docId: string }[] }
const ftsDiagnostics: FtsDiagnostic[] = [];
let currentStage = "setup";

// --- Synthetic in-memory harness (same story as multi-project.test.ts; NOT Postgres).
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

async function setup(): Promise<{ repo: InMemoryRepo; store: MemoryStore }> {
  resetContexts();
  const repo = new InMemoryRepo();
  const maps = repo as unknown as RepoMaps;
  maps.projectsById.set(GLOBEX_ID, { id: GLOBEX_ID, accountId: DEMO_PROJECT.accountId, name: "Globex CRM", ownerId: "maya" });
  maps.projectsById.set(INITECH_ID, { id: INITECH_ID, accountId: DEMO_PROJECT.accountId, name: "Initech Portal", ownerId: "maya" });
  maps.milestonesById.set("ac0e0104-0104-4004-8004-000000000104", { id: "ac0e0104-0104-4004-8004-000000000104", projectId: GLOBEX_ID, name: "Launch", targetDate: "2026-12-20", status: "upcoming", sourceMeetingId: null });
  maps.milestonesById.set("ac0e0204-0204-4004-8004-000000000204", { id: "ac0e0204-0204-4004-8004-000000000204", projectId: INITECH_ID, name: "Release", targetDate: "2026-12-25", status: "upcoming", sourceMeetingId: null });
  maps.tasksById.set("ac0e0111-0111-4011-8011-000000000111", { id: "ac0e0111-0111-4011-8011-000000000111", projectId: GLOBEX_ID, accountId: null, title: "Reindex search", ownerId: "maya", dueDate: null, status: "todo", blockedReason: null, sourceMeetingId: null });
  maps.tasksById.set("ac0e0211-0211-4011-8011-000000000211", { id: "ac0e0211-0211-4011-8011-000000000211", projectId: INITECH_ID, accountId: null, title: "Setup infra", ownerId: "maya", dueDate: null, status: "todo", blockedReason: null, sourceMeetingId: null });
  const store = createInMemoryMemoryStore();
  const search = store.searchFts!.bind(store);
  store.searchFts = async (actor: AuthClaims, query: string, limit: number): Promise<MemoryDocument[]> => {
    const docs = (await search(actor, query, limit)).filter((doc) =>
      query.toLowerCase().split(/\s+/).filter(Boolean).every((term) => doc.text.toLowerCase().includes(term)),
    );
    ftsDiagnostics.push({ stage: currentStage, query, hits: docs.map((d) => ({ sourceId: d.sourceId, docId: d.id })) });
    return docs;
  };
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
  await store.registerSource!(CLAIMS, "meeting", M_MISLEADING);
  await store.upsertDocuments(CLAIMS, [{
    id: `${M_MISLEADING}:0`, workspaceId: WORKSPACE_ID, sourceType: "meeting", sourceId: M_MISLEADING,
    revision: 2, authority: "statement", text: MISLEADING_TEXT, speaker: null,
    startOffset: 0, endOffset: MISLEADING_TEXT.length, occurredAt: Date.now(), contentHash: M_MISLEADING,
  }]);
  await store.registerSource!(CLAIMS, "project", INITECH_ID);
  return { repo, store };
}

const assertions: { name: string; pass: boolean }[] = [];
const check = (name: string, pass: boolean): void => {
  assertions.push({ name, pass });
};
const stageErrors: Record<string, string> = {};
const errorText = (e: unknown): string =>
  (e instanceof Error ? `${e.name}: ${e.message}` : "unknown error").slice(0, 500);

let q1Result: Record<string, unknown> = { attempted: false };
let q2Result: Record<string, unknown> = { attempted: false };
let extraction: Record<string, unknown> = { attempted: false };

// --- Q1: two-project answer.
try {
  const q1 = "What is holding up Acme Payments Integration and Globex CRM?";
  const s1 = await setup();
  currentStage = "twoProject";
  const t1 = Date.now();
  const r1 = await askV2Question({ repo: s1.repo, store: s1.store, claims: CLAIMS, question: q1, llm });
  const r1Claims = (r1 as { claims?: unknown }).claims ?? [];
  const globexMeetingRef = (
    (r1Claims as { text: string; evidence: Record<string, unknown>[] }[])
      .flatMap((c) => c.evidence)
      .find((e) => e["sourceType"] === "meeting" && e["sourceId"] === M_GLOBEX)
  ) ?? null;
  q1Result = { attempted: true, question: q1, ms: Date.now() - t1, kind: r1.kind, answer: r1.answer, claims: r1Claims };
  check("q1 kind=answer", r1.kind === "answer");
  check("q1 cites Acme blocked task", r1.answer.includes("Acme Payments Integration — Blocked: Waiting on the vendor fix"));
  check("q1 cites Globex meeting statement verbatim", r1.answer.includes(`Globex CRM — Meeting statement: ${GLOBEX_TEXT}`));
  check("q1 Globex citation keeps excerpt/offsets/revision", Boolean(globexMeetingRef)
    && globexMeetingRef["excerpt"] === GLOBEX_TEXT
    && globexMeetingRef["startOffset"] === 0
    && globexMeetingRef["endOffset"] === GLOBEX_TEXT.length
    && globexMeetingRef["revision"] === 2
    && globexMeetingRef["authority"] === "statement");
  check("q1 excludes unlinked misleading meeting", !r1.answer.includes(MISLEADING_TEXT));
} catch (error) {
  stageErrors["twoProject"] = errorText(error);
  check("q1 stage completed without throwing", false);
}

// --- Q2: partial with named missing project.
try {
  const q2 = "What is holding up Acme Payments Integration and Initech Portal?";
  const s2 = await setup();
  currentStage = "partialMissing";
  const t2 = Date.now();
  const r2 = await askV2Question({ repo: s2.repo, store: s2.store, claims: CLAIMS, question: q2, llm });
  const r2Missing = (r2 as { missing?: string[] }).missing ?? [];
  q2Result = {
    attempted: true, question: q2, ms: Date.now() - t2, kind: r2.kind, answer: r2.answer,
    missing: r2Missing, claims: (r2 as { claims?: unknown }).claims ?? [],
  };
  check("q2 kind=partial", r2.kind === "partial");
  check("q2 preserves Acme blocked reason", r2.answer.includes("Acme Payments Integration — Blocked: Waiting on the vendor fix"));
  check("q2 names Initech missing explicitly", r2Missing.some((m) => m.includes("No blocked reason is recorded for Initech Portal")));
} catch (error) {
  stageErrors["partialMissing"] = errorText(error);
  check("q2 stage completed without throwing", false);
}

// --- Extraction format smoke (skipped with --ask-only). Uses a low-effort
// client: at effort `max` the 4000-token smoke cap is consumed by reasoning
// before final JSON on the large extraction schema (observed run 1).
if (!askOnly) {
  try {
    if (attempts.length < MAX_ATTEMPTS && !providerFailed) {
      const extractClient = makeClient("low");
      const transcript =
        "Maya: The Acme go-live moves to 3 December. Arjun, please fix the webhook signature validation by Friday. I will notify Acme Corp of the new date today.";
      const context = { zoneId: "customer_room", accountName: "Acme Corp", projectName: "Acme Payments Integration" };
      extraction = { attempted: true, reasoningEffort: "low", note: "low effort: smoke cap 4000 output tokens is consumed by max-effort reasoning on the large extraction schema" };
      const raw = await extractClient.extractMeeting(transcript, context);
      let parsed = ExtractionResult.safeParse(raw);
      if (!parsed.success && attempts.length < MAX_ATTEMPTS) {
        const feedback = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 500);
        const retried = await extractClient.extractMeetingWithFeedback(transcript, context, feedback);
        extraction["feedbackRetryAttempted"] = true;
        parsed = ExtractionResult.safeParse(retried);
      }
      if (parsed.success) {
        extraction["valid"] = true;
        extraction["result"] = parsed.data;
      } else {
        extraction["valid"] = false;
        extraction["issues"] = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
      }
      check("extraction validates against ExtractionResult", extraction["valid"] === true);
    } else {
      extraction = { attempted: false, reason: "attempt budget exhausted or provider already failed" };
      check("extraction validates against ExtractionResult", false);
    }
  } catch (error) {
    extraction["attempted"] = true;
    extraction["valid"] = false;
    extraction["error"] = errorText(error);
    stageErrors["extraction"] = errorText(error);
    check("extraction validates against ExtractionResult", false);
  }
} else {
  extraction = { attempted: false, reason: "--ask-only: extraction stage skipped this run" };
}

const transportOk = attempts.length > 0 && attempts.every((a) => a.ok);
const allCompleted = attempts.length > 0 && attempts.every((a) => a.payloadStatus === "completed");
check(`attempts within cap (<)=${MAX_ATTEMPTS})`, attempts.length <= MAX_ATTEMPTS);
check("every transport attempt succeeded (HTTP ok)", transportOk);
check("every transport attempt completed (payload status=completed)", allCompleted);
const overallPass = assertions.every((a) => a.pass);

const totals = attempts.reduce(
  (acc, a) => ({
    inputTokens: acc.inputTokens + (a.usage?.inputTokens ?? 0),
    outputTokens: acc.outputTokens + (a.usage?.outputTokens ?? 0),
    reasoningTokens: acc.reasoningTokens + (a.usage?.reasoningTokens ?? 0),
  }),
  { inputTokens: 0, outputTokens: 0, reasoningTokens: 0 },
);

const artifact = {
  date: new Date().toISOString().slice(0, 10),
  mode: "live",
  askOnly,
  model: MODEL,
  endpoint: "https://api.meta.ai/v1/responses",
  transport: llm.transport,
  settings: {
    reasoningEffort,
    temperature: 1,
    topP: 1,
    timeoutMsPerAttempt: TIMEOUT_MS,
    maxOutputTokensPerAttempt: MAX_OUTPUT_TOKENS,
    maxTransportAttempts: MAX_ATTEMPTS,
    maxRetries: 1,
  },
  path: "createLlm (apps/server/src/llm/factory.ts) -> MetaLlm Responses transport -> askV2Question pipeline; extraction via the same client",
  database: "InMemory harness with all-term FTS filter modelling Postgres plainto_tsquery (NOT Postgres). Cloud Postgres replay remains open/unverified.",
  records: "synthetic only (Acme Payments Integration, Globex CRM, Initech Portal; Acme blocked task, Globex meeting-only, Initech no blocker evidence) + synthetic extraction transcript",
  attempts,
  totals: { transportAttempts: attempts.length, ...totals },
  adapterTotals: llm.totalUsage,
  adapterTransportAttempts: llm.transportAttempts,
  results: { twoProject: q1Result, partialMissing: q2Result },
  extraction,
  diagnostics: { plans: planCaptures, ftsQueries: ftsDiagnostics },
  dispatchJournal: JOURNAL_PATH.pathname.split("/").pop(),
  stageErrors,
  assertions,
  overallPass,
  budgetNote:
    "Ember usage labelled in tokens only under the owner's free-week instruction. No USD reservation invented for Ember. Historical Spark ledgers untouched (reviewer-restored total at least USD18.50/20, actual billing unknown); paid Spark runner stays disabled; no ledger/truncation script was run.",
};
await writeFile(OUT_PATH, JSON.stringify(artifact, null, 2) + "\n");
console.log(
  JSON.stringify({
    overallPass,
    attempts: attempts.length,
    totals: artifact.totals,
    assertions,
    stageErrors,
    artifact: `docs/benchmarks/v2/${OUT_FILENAME}`,
  }),
);
process.exitCode = overallPass ? 0 : 1;
