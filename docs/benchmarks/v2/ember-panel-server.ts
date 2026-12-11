/**
 * Ember panel-demo server launcher (PHASE_2_EMBER_PANEL_DEMO): starts the
 * EXISTING server (buildDeps -> createServer, same wiring as
 * apps/server/src/index.ts) with the real Ember Responses LlmClient, but
 * routes its transport through a bounded counting fetch injected via
 * createLlm's supported `fetch` option (dependency injection into deps.llm;
 * no product code changes, no fake/mock responses: the UI calls this real
 * server and this server calls Ember).
 *
 * Offline by default (no server, no network, no journal):
 *   node --env-file=.env.local ./apps/server/node_modules/tsx/dist/cli.mjs docs/benchmarks/v2/ember-panel-server.ts
 *
 * Live (explicit, Ember only):
 *   $env:V2_ENABLED="1"; $env:HISTORICAL_FIXTURE="1"; $env:PORT="2567"; $env:WS_PING_RELAXED="1"
 *   node --env-file=.env.local ./apps/server/node_modules/tsx/dist/cli.mjs docs/benchmarks/v2/ember-panel-server.ts --live
 * Then start the web app separately with VITE_API=http (see the task report).
 *
 * Bounds for this demonstration run: at most 6 Ember transport attempts in
 * total (retries included; each dispatch is journaled BEFORE transport and
 * the cap is checked before dispatch, so a blocked attempt never reaches the
 * provider), 30s per attempt (adapter timeout), max 4000 output tokens per
 * attempt (adapter default passed explicitly). After the cap the fetch
 * refuses dispatch and the Ask pipeline falls back deterministically; no
 * further Ember calls are made by this process. Restarting the launcher
 * starts a NEW bounded run with a new journal — that is a new budget, not a
 * way to extend this delivery's.
 *
 * Data is the existing local in-memory demo (seeded Acme demo records plus
 * the opt-in labelled HISTORICAL_FIXTURE Alpha/Beta synthetic fixture).
 * This is NOT Postgres and proves nothing about the database path. The
 * server binds 127.0.0.1 only. The API key comes from --env-file=.env.local
 * (git-ignored) and is never logged. Historical Spark ledgers and prior
 * artifacts are never read or rewritten here.
 *
 * Dispatch journal: docs/benchmarks/v2/ember-panel-demo-attempts-<stamp>.jsonl
 * (new timestamped file per run; append-only; one "dispatch" line written
 * and awaited BEFORE each transport attempt, one "result" line appended
 * after it returns).
 */
import { appendFile } from "node:fs/promises";
import { loadEnv } from "../../../apps/server/src/env.js";
import { buildDeps } from "../../../apps/server/src/deps.js";
import { createServer } from "../../../apps/server/src/server.js";
import { createLlm } from "../../../apps/server/src/llm/factory.js";
import { resetContexts } from "../../../apps/server/src/ask/v2/context.js";
import { OfficeRoom } from "../../../apps/server/src/room/office.room.js";
import { startIndexingPoller } from "../../../apps/server/src/indexing/poller.js";
import type { MetaReasoningEffort } from "../../../apps/server/src/llm/meta.js";

const MODEL = "muse-ember-1.1";
const MAX_ATTEMPTS = 6;
const TIMEOUT_MS = 30_000;
const MAX_OUTPUT_TOKENS = 4000;
const RUN_STAMP = new Date().toISOString().replace(/[:.]/g, "-");
const JOURNAL_PATH = new URL(`./ember-panel-demo-attempts-${RUN_STAMP}.jsonl`, import.meta.url);
const live = process.argv.includes("--live");

if (!live) {
  console.log(
    JSON.stringify({
      mode: "offline",
      note: "No server started and no network calls made. Re-run with --live and .env.local for the bounded Ember panel demo.",
      caps: {
        maxTransportAttempts: MAX_ATTEMPTS,
        timeoutMsPerAttempt: TIMEOUT_MS,
        maxOutputTokensPerAttempt: MAX_OUTPUT_TOKENS,
        model: MODEL,
      },
      requiredEnv: ["LLM_API_KEY + LLM_MODEL=muse-ember-1.1 (via --env-file=.env.local)", "V2_ENABLED=1", "HISTORICAL_FIXTURE=1", "PORT"],
      journal: `docs/benchmarks/v2/ember-panel-demo-attempts-<stamp>.jsonl (created only with --live)`,
    }),
  );
  process.exit(0);
}

const assertEnvFlag = (name: string): void => {
  const value = process.env[name];
  if (value !== "1" && value?.toLowerCase() !== "true") {
    throw new Error(`ember panel server: ${name}=1 is required for this labelled demo (see file header)`);
  }
};
assertEnvFlag("V2_ENABLED");
assertEnvFlag("HISTORICAL_FIXTURE");
if (process.env.DATABASE_URL) {
  throw new Error(
    "ember panel server: DATABASE_URL is set; this demo is the labelled in-memory path only (unset DATABASE_URL). It does not prove Postgres.",
  );
}
const apiKey = process.env.LLM_API_KEY ?? "";
const model = process.env.LLM_MODEL ?? "";
const baseURL = process.env.LLM_BASE_URL ?? "https://api.meta.ai/v1";
if (!apiKey) throw new Error("ember panel server: LLM_API_KEY is required with --live (via --env-file=.env.local)");
if (model !== MODEL) {
  throw new Error(`ember panel server: refusing non-Ember LLM_MODEL (${model || "<unset>"}); no model substitution`);
}
const reasoningEffort = (process.env.LLM_REASONING_EFFORT as MetaReasoningEffort | undefined) || "low";
if (!["none", "minimal", "low", "medium", "high", "xhigh", "max"].includes(reasoningEffort)) {
  throw new Error("ember panel server: LLM_REASONING_EFFORT is not a supported effort value");
}

// --- Bounded counting transport: cap checked BEFORE dispatch; dispatch
// journaled (awaited) BEFORE transport, so attempts survive a crash.
let dispatched = 0;
const nativeFetch = globalThis.fetch;
const baseOrigin = new URL(baseURL).origin;
const boundedFetch: typeof fetch = async (url, init) => {
  const urlStr = String(url);
  if (dispatched >= MAX_ATTEMPTS) {
    throw new Error(`ember panel demo: attempt budget exhausted (${MAX_ATTEMPTS}); refusing further dispatch`);
  }
  const parsedUrl = new URL(urlStr);
  if (parsedUrl.origin !== baseOrigin || !parsedUrl.pathname.endsWith("/responses")) {
    throw new Error(`ember panel demo: unexpected endpoint ${parsedUrl.origin}${parsedUrl.pathname}`);
  }
  const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
  if (body["model"] !== MODEL) throw new Error(`ember panel demo: unexpected model ${String(body["model"])}`);
  const maxOut = body["max_output_tokens"];
  if (typeof maxOut === "number" && maxOut > MAX_OUTPUT_TOKENS) {
    throw new Error(`ember panel demo: max_output_tokens ${maxOut} exceeds cap ${MAX_OUTPUT_TOKENS}`);
  }
  const n = dispatched + 1;
  await appendFile(
    JOURNAL_PATH,
    JSON.stringify({ phase: "dispatch", dispatchedAt: new Date().toISOString(), model: MODEL, n, maxOutputTokens: maxOut ?? null }) + "\n",
  );
  dispatched = n;
  const started = Date.now();
  let response: Response;
  try {
    response = await nativeFetch(url, init);
  } catch (error) {
    await appendFile(
      JOURNAL_PATH,
      JSON.stringify({
        phase: "result", n, ok: false, status: null, payloadStatus: null, usage: null,
        errorName: error instanceof Error ? error.name : "network error", ms: Date.now() - started,
      }) + "\n",
    ).catch(() => undefined);
    throw error;
  }
  let payloadStatus: string | null = null;
  let usage: { inputTokens: number; outputTokens: number; reasoningTokens: number } | null = null;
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
  } catch {
    // Non-JSON body: status/ok are still journaled below.
  }
  await appendFile(
    JOURNAL_PATH,
    JSON.stringify({
      phase: "result", n, ok: response.ok, status: response.status, payloadStatus, usage,
      ms: Date.now() - started,
    }) + "\n",
  ).catch(() => undefined);
  return response;
};

const env = loadEnv();
const deps = buildDeps(env);
deps.llm = createLlm({
  apiKey,
  baseURL,
  model: MODEL,
  transport: "responses",
  reasoningEffort,
  timeoutMs: TIMEOUT_MS,
  maxOutputTokens: MAX_OUTPUT_TOKENS,
  maxRetries: 1,
  fetch: boundedFetch,
});
resetContexts();
const { maybeSeedHistoricalFixture } = await import("../../../apps/server/src/dev/historicalFixture.js");
await maybeSeedHistoricalFixture(deps.repo);
OfficeRoom.verifier = deps.auth;
OfficeRoom.chatPersist = deps.chat;
const gameServer = createServer(deps);
await gameServer.listen(env.PORT, "127.0.0.1");
const poller = deps.v2Enabled ? startIndexingPoller(deps) : undefined;
console.log(
  `[ember-panel] ready on http://127.0.0.1:${env.PORT} model=${MODEL} transport=responses effort=${reasoningEffort} ` +
    `cap=${MAX_ATTEMPTS} timeoutMs=${TIMEOUT_MS} maxOutputTokens=${MAX_OUTPUT_TOKENS} ` +
    `journal=docs/benchmarks/v2/ember-panel-demo-attempts-${RUN_STAMP}.jsonl data=in-memory-labelled-historical-fixture(not-postgres)`,
);
const shutdown = (): void => {
  poller?.stop();
  console.log(`[ember-panel] stopped dispatched=${dispatched}/${MAX_ATTEMPTS}`);
  void gameServer.gracefullyShutdown(false).catch(() => undefined).finally(() => process.exit(0));
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
