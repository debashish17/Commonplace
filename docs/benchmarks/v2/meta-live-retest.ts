/** Bounded retest after live alignment; preserves original artifacts and ledger. */
import { readFile, writeFile } from "node:fs/promises";
import { MetaLlm } from "../../../apps/server/src/llm/meta.js";
import { buildCorpus } from "../../../apps/server/src/eval/corpus.js";
import { EvalRepo } from "../../../apps/server/src/eval/repo.js";
import { ingestCorpus } from "../../../apps/server/src/eval/v2run.js";
import { askV2Question } from "../../../apps/server/src/ask/v2/pipeline.js";
import { resetContexts, clearContext } from "../../../apps/server/src/ask/v2/context.js";

const model = "muse-spark-1.3-contributor";
const key = process.env.LLM_API_KEY;
if (!key) throw new Error("LLM_API_KEY missing; no request made");
const ledgerPath = new URL("./meta-live-ledger.json", import.meta.url);
type Attempt = { status?: number; bytes: number; usage?: Record<string, unknown>; error?: string; ms?: number };
let ledger: { model: string; authorizedUSD: number; reservationPerAttemptUSD: number; reservedUSD: number; attempts: Attempt[] };
try {
  ledger = JSON.parse(await readFile(ledgerPath, "utf8"));
} catch (error) {
  if ((error as { code?: string }).code !== "ENOENT") throw error;
  ledger = { model, authorizedUSD: 20, reservationPerAttemptUSD: 0.1, reservedUSD: 0, attempts: [] };
}
// Update authorization to $20 total, preserve prior attempts
let attempts: Attempt[] = ledger.attempts ?? [];
const startAttempts = attempts.length;
const authorizedUSD = 20;
const reservationPerAttemptUSD = 0.1;
const maxNewAttempts = 30;
const maxElapsedMs = 15 * 60 * 1000;
const experimentStart = Date.now();
const saveLedger = () =>
  writeFile(
    ledgerPath,
    JSON.stringify(
      { model, authorizedUSD, reservationPerAttemptUSD, reservedUSD: attempts.length * reservationPerAttemptUSD, attempts },
      null,
      2,
    ),
  );
// Ensure ledger reflects $20 even before any new attempt
await saveLedger();

const nativeFetch = globalThis.fetch;
const transport: typeof fetch = async (url, options) => {
  if (new URL(String(url)).origin !== "https://api.meta.ai") throw new Error("Unexpected provider origin");
  const body = JSON.parse(String(options?.body));
  if (body.model !== model || body.tools?.length) throw new Error("Unexpected model/tools");
  body.max_tokens = 2000;
  const serialized = JSON.stringify(body);
  const bytes = Buffer.byteLength(serialized, "utf8");
  // Conservative per-attempt reservation $0.10 exceeds byte-based estimate at $0.10/M input, $0.20/M output, $0.002/M cached
  if (bytes > 100000) throw new Error("Experiment budget exhausted: byte cap");
  if (attempts.length * reservationPerAttemptUSD >= authorizedUSD) throw new Error("Experiment budget exhausted: dollar ceiling");
  if (attempts.length - startAttempts >= maxNewAttempts) throw new Error("Experiment budget exhausted: 30 new attempts limit");
  if (Date.now() - experimentStart >= maxElapsedMs) throw new Error("Experiment budget exhausted: 15 minute limit");
  const attempt: Attempt = { bytes };
  attempts.push(attempt);
  await saveLedger();
  const start = Date.now();
  try {
    const response = await nativeFetch(url, {
      ...options,
      body: serialized,
      signal: options?.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(45000)]) : AbortSignal.timeout(45000),
    });
    attempt.status = response.status;
    const data = (await response.clone().json().catch(() => null)) as { usage?: Record<string, unknown>; error?: { message?: string } } | null;
    if (data?.usage) attempt.usage = data.usage as Record<string, unknown>;
    if (!response.ok) attempt.error = String(data?.error?.message ?? "Provider error").replaceAll(key!, "[REDACTED]").slice(0, 1200);
    return response;
  } catch (error) {
    attempt.error = (error as Error).name;
    throw error;
  } finally {
    attempt.ms = Date.now() - start;
    await saveLedger();
  }
};
const adapter = new MetaLlm({
  apiKey: key,
  baseURL: "https://api.meta.ai/v1",
  model,
  maxRetries: 0,
  fetch: transport,
  responseFormat: process.argv.includes("--json-object") ? "json_object" : "json_schema",
});
const trace: unknown[] = [];
const llm = {
  extractMeeting: adapter.extractMeeting.bind(adapter),
  answer: adapter.answer.bind(adapter),
  plan: async (input: Parameters<MetaLlm["plan"]>[0]) => {
    try {
      const result = await adapter.plan({ ...input, maxOutputTokens: 2000 });
      trace.push({ stage: "plan", result });
      return result;
    } catch (error) {
      trace.push({ stage: "plan", error: (error as Error).name });
      throw error;
    }
  },
  answerV2: async (input: Parameters<MetaLlm["answerV2"]>[0]) => {
    try {
      const result = await adapter.answerV2({ ...input, maxOutputTokens: 2000 });
      trace.push({ stage: "assertions", result });
      return result;
    } catch (error) {
      trace.push({ stage: "assertions", error: (error as Error).name });
      throw error;
    }
  },
};
const cases = [
  ["ws-eval-01", "eval-person-01", "Compare Acme Payments Integration and Acme Billing Portal status"],
  ["ws-eval-01", "eval-person-01", "How do Acme Payments Integration and Acme Billing Portal differ on milestone timing?"],
  ["ws-eval-02", "eval-person-07", "What is the status of Globex CRM, who owns its open tasks and how many are there?"],
  ["ws-eval-02", "eval-person-07", "Give me Globex CRM's milestone, owners and open task count"],
  ["ws-eval-02", "eval-person-07", "What changed for Globex CRM?"],
  ["ws-eval-02", "eval-person-07", "Who approved that change?"],
  ["ws-eval-01", "eval-person-01", "What is the status of Acme?"],
  ["ws-eval-01", "eval-person-01", "What is the approved go-live for Acme Payments Integration?"],
  ["ws-eval-03", "eval-person-11", "What was rejected for Initech Core?"],
  ["ws-eval-02", "eval-person-07", "Why is Globex CRM delayed?"],
  ["ws-eval-02", "eval-person-07", "What is the CEO of Globex CRM?"],
  ["ws-eval-03", "eval-person-11", "Why is Initech Core delayed?"],
];
const corpus = buildCorpus();
const repo = new EvalRepo(corpus);
const output = new URL("./meta-live-retest-results.json", import.meta.url);
const records: unknown[] = [];
resetContexts();
for (const [index, item] of cases.entries()) {
  if (Date.now() - experimentStart >= maxElapsedMs) {
    console.log(JSON.stringify({ stopped: "15 minute limit", case: index + 1 }));
    break;
  }
  if (attempts.length - startAttempts >= maxNewAttempts) {
    console.log(JSON.stringify({ stopped: "30 new attempts limit", case: index + 1 }));
    break;
  }
  const [workspaceId, userId, question] = item as [string, string, string];
  const claims = { workspaceId, userId, name: corpus.people.find((p) => p.id === userId)!.name };
  if (index !== 5) clearContext(userId, workspaceId);
  const store = await ingestCorpus(corpus, claims);
  const start = Date.now();
  const traceStart = trace.length;
  const callStart = attempts.length;
  const response = await askV2Question({
    repo,
    store,
    claims,
    question,
    llm,
    now: Date.parse("2026-12-01T12:00:00Z"),
    priorTurns: index === 5 ? [cases[4]![2]!] : [],
  });
  records.push({ id: index + 1, question, response, ms: Date.now() - start, providerCalls: attempts.length - callStart, trace: trace.slice(traceStart) });
  await writeFile(output, JSON.stringify({ model, records }, null, 2));
  console.log(JSON.stringify({ case: index + 1, kind: response.kind, calls: attempts.length - callStart, ms: Date.now() - start }));
  if (attempts.slice(callStart).some((a) => a.status !== undefined && a.status >= 400)) {
    console.log(JSON.stringify({ stopped: "provider error", case: index + 1 }));
    break;
  }
  if (attempts.length - startAttempts >= 3 && attempts.slice(-3).every((a) => a.status !== 200 && a.status !== undefined)) {
    console.log(JSON.stringify({ stopped: "3 consecutive non-200", case: index + 1 }));
    break;
  }
}
console.log(
  JSON.stringify({
    artifact: output.pathname,
    startAttempts,
    endAttempts: attempts.length,
    newAttempts: attempts.length - startAttempts,
    reservedUSD: attempts.length * reservationPerAttemptUSD,
    authorizedUSD,
    remainingUSD: authorizedUSD - attempts.length * reservationPerAttemptUSD,
  }),
);
