// V2-3B live validation — LOCAL one-shot Meta bridge agent (owner machine ONLY).
//
// This process is the only piece of the validation topology that may read a
// provider key. It reads LLM_* from the repo-root .env.local (or process env)
// on the owner's machine, builds the product client via createLlm (ARCH 12.5,
// muse-ember-1.1 only), and speaks a narrow JSON-lines stdio protocol:
//
//   in : {"id":1,"op":"extractMeeting","transcript":"...","context":{...}}
//   out: {"id":1,"ok":true,"callIndex":1,"transportAttempts":n,
//         "totalUsage":{...},"result":<raw extraction>}
//        {"id":1,"ok":false,"callIndex":n,"errorKind":"..."}
//
// Guards (no arbitrary prompt relay):
//   * only op === "extractMeeting" is accepted; answer/plan/answerV2 refuse;
//   * configured model must be an Ember model (muse-ember-1.1), else refuse;
//   * transcript must be a non-empty string of at most 6000 chars and must
//     not look like credential material;
//   * at most --max-calls (default 2, hard cap 2) extraction dispatches in
//     this process lifetime — enough for the product pipeline's single
//     validation retry, never silent beyond that. Every dispatch is
//     journalled (counts/hash/length only) BEFORE it is sent;
//   * stderr carries counts and model/transport names only — never the key,
//     never the transcript, never prompts. The key is never written anywhere.
//
// The agent serves one exercise run and exits on stdin EOF. It is never
// imported by product code and must never be deployed or copied into the
// sandbox with credentials. The sandbox side receives only the resulting
// synthetic extraction JSON (see validation-server.mts).
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createLlm } from "../../../../apps/server/src/llm/factory.js";
import { MetaLlm } from "../../../../apps/server/src/llm/meta.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../../..");

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : undefined;
}

function loadDotEnvLocal(): Record<string, string> {
  const path = resolve(repoRoot, ".env.local");
  if (!existsSync(path)) return {};
  const values: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    values[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  return values;
}

const fileEnv = loadDotEnvLocal();
const pick = (name: string): string | undefined => process.env[name] ?? fileEnv[name];
const model = pick("LLM_MODEL") ?? "muse-ember-1.1";
if (!model.toLowerCase().includes("ember")) {
  console.error("[bridge-agent] refused: configured model is not an Ember model");
  process.exit(3);
}
const transportRaw = pick("LLM_TRANSPORT");
const transport =
  transportRaw === "responses" || transportRaw === "chat_completions" ? transportRaw : undefined;
const effortRaw = pick("LLM_REASONING_EFFORT");
const reasoningEffort = (
  ["none", "minimal", "low", "medium", "high", "xhigh", "max"].includes(effortRaw ?? "")
    ? effortRaw
    : undefined
) as never;

const llm = createLlm({
  apiKey: pick("LLM_API_KEY"),
  baseURL: pick("LLM_BASE_URL"),
  model,
  transport,
  reasoningEffort,
});
if (!(llm instanceof MetaLlm)) {
  console.error("[bridge-agent] refused: no live Meta client configured (key missing locally)");
  process.exit(3);
}

const maxCalls = Math.min(2, Math.max(1, Number(argValue("--max-calls") ?? "2") || 2));
const journalPath = argValue("--journal");
let calls = 0;
console.error(
  `[bridge-agent] ready model=${model} transport=${llm.transport} maxExtractCalls=${maxCalls}`,
);

function send(payload: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of rl) {
  const text = line.trim();
  if (!text) continue;
  let req: Record<string, unknown>;
  try {
    req = JSON.parse(text) as Record<string, unknown>;
  } catch {
    send({ ok: false, errorKind: "malformed-json" });
    continue;
  }
  const id = req["id"] ?? null;
  if (req["op"] !== "extractMeeting") {
    send({ id, ok: false, callIndex: calls, errorKind: "refused-op" });
    continue;
  }
  const transcript = req["transcript"];
  const context = (req["context"] ?? {}) as Record<string, unknown>;
  const contextOk =
    typeof context === "object" &&
    context !== null &&
    Object.entries(context).every(
      ([k, v]) => ["zoneId", "accountName", "projectName", "agenda"].includes(k) && typeof v === "string",
    );
  if (
    typeof transcript !== "string" ||
    transcript.length === 0 ||
    transcript.length > 6000 ||
    /bearer\s|api[_-]?key|secret[_-]?key|sk-[A-Za-z0-9]/i.test(transcript) ||
    !contextOk
  ) {
    send({ id, ok: false, callIndex: calls, errorKind: "refused-input" });
    continue;
  }
  if (calls >= maxCalls) {
    send({ id, ok: false, callIndex: calls, errorKind: "refused-cap" });
    continue;
  }
  calls += 1;
  const callIndex = calls;
  // Journal BEFORE dispatch: this attempt is spent whether or not it returns.
  if (journalPath) {
    appendFileSync(
      journalPath,
      `${JSON.stringify({
        ts: new Date().toISOString(),
        event: "pre-dispatch",
        callIndex,
        model,
        transcriptChars: transcript.length,
        transcriptSha256: createHash("sha256").update(transcript).digest("hex"),
      })}\n`,
    );
  }
  const before = llm.transportAttempts;
  try {
    const result = await llm.extractMeeting(transcript, context as never);
    send({
      id,
      ok: true,
      callIndex,
      transportAttempts: llm.transportAttempts - before,
      totalUsage: llm.totalUsage,
      result,
    });
  } catch (error) {
    send({
      id,
      ok: false,
      callIndex,
      transportAttempts: llm.transportAttempts - before,
      totalUsage: llm.totalUsage,
      errorKind: error instanceof Error ? error.name : "unknown-error",
    });
  }
  console.error(`[bridge-agent] extractMeeting call=${callIndex} done`);
}
console.error(`[bridge-agent] stdin EOF; calls=${calls} transportAttempts=${llm.transportAttempts}`);
