// V2-3B live-validation harness — isolated server boot (SANDBOX ONLY).
// Runs ONLY inside the Docker Cloud sandbox checkout, spawned by
// preflight.mjs. It is never imported by product code and must never be
// deployed. The provider key never enters the sandbox: LLM_API_KEY is
// empty by construction in the spawn env.
//
// Stage separation (disclosed, labelled in every artifact):
//   * EXTRACTION = bridge replay injection. VALIDATION_EXTRACTION_FILE
//     holds the raw extraction obtained locally through the one-shot
//     stdio bridge (bridge-agent.mts -> product createLlm, muse-ember-1.1)
//     over the exact synthetic transcript. This server's LlmClient seam
//     returns that object for the harness transcript; the real pipeline
//     still Zod-validates, grounds quotes/dates and maps conflicts.
//     The cloud server itself contacts no provider. If the file is
//     absent or the transcript does not match, the deterministic
//     FixtureLlm behaviour is kept (inventing nothing).
//   * REAL everything else: real buildDeps/createServer, real HTTP
//     routes, real caption buffer + live: session save, real approval
//     records, real Ask delegation to the fixture path (as on a keyless
//     product server).
// Counts only on stderr: never transcript text, never prompts, never keys.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildDeps } from "../../../../apps/server/src/deps.js";
import { loadEnv } from "../../../../apps/server/src/env.js";
import { FixtureLlm } from "../../../../apps/server/src/llm/fixture.js";
import { fixtureAnswer } from "../../../../apps/server/src/ask/index.js";
import type { LlmClient, V2AnswerInput, V2PlanInput } from "../../../../apps/server/src/llm/types.js";
import { OfficeRoom } from "../../../../apps/server/src/room/office.room.js";
import { createServer } from "../../../../apps/server/src/server.js";

export const HARNESS_MAYA_LINE =
  "I suggest we move the Acme go-live to December 5, 2026.";
export const HARNESS_ARJUN_LINE =
  "Confirmed. The Acme go-live moves to December 12, 2026.";

function loadBridgeExtraction(): unknown | null {
  const path = process.env.VALIDATION_EXTRACTION_FILE;
  if (!path || !existsSync(path)) return null;
  const parsed = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  // Accept either the raw extraction or a wrapper {result: ...}.
  return parsed && typeof parsed === "object" && "result" in parsed ? parsed["result"] : parsed;
}

class BridgeReplayLlm implements LlmClient {
  private readonly fixture = new FixtureLlm(fixtureAnswer);
  private readonly injected: unknown | null;
  private readonly mailboxDir: string | null;
  private extractCalls = 0;

  constructor(injected: unknown | null) {
    this.injected = injected;
    this.mailboxDir = process.env.VALIDATION_MAILBOX_DIR || null;
    if (this.mailboxDir) mkdirSync(this.mailboxDir, { recursive: true });
  }

  /**
   * Mailbox bridge mode: hand the (synthetic-validation) transcript to a
   * local watcher through files in the sandbox mailbox; the watcher feeds
   * it to the one-shot stdio bridge agent on the owner's machine and
   * writes the raw extraction back. Counts/chars only on stderr. On
   * timeout or a non-matching transcript the fixture behaviour is kept.
   */
  private async mailboxExtract(transcript: string, context: unknown): Promise<unknown | null> {
    const dir = this.mailboxDir;
    if (!dir || !/acme/i.test(transcript) || transcript.length > 6000) return null;
    this.extractCalls += 1;
    const seq = this.extractCalls;
    const reqPath = join(dir, `request-${seq}.json`);
    const resPath = join(dir, `response-${seq}.json`);
    const tmpPath = join(dir, `request-${seq}.tmp`);
    writeFileSync(tmpPath, JSON.stringify({ seq, transcript, context }));
    renameSync(tmpPath, reqPath);
    console.error(`[validation-harness] mailbox request seq=${seq} chars=${transcript.length}`);
    const timeoutMs = Number(process.env.VALIDATION_MAILBOX_TIMEOUT_MS ?? "150000") || 150000;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (existsSync(resPath)) {
        try {
          const parsed = JSON.parse(readFileSync(resPath, "utf8")) as Record<string, unknown>;
          const result =
            parsed && typeof parsed === "object" && "result" in parsed ? parsed["result"] : parsed;
          rmSync(resPath, { force: true });
          rmSync(reqPath, { force: true });
          console.error(`[validation-harness] mailbox response seq=${seq} ok=true`);
          return result;
        } catch {
          // Partial write: keep waiting briefly.
        }
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    rmSync(reqPath, { force: true });
    console.error(`[validation-harness] mailbox timeout seq=${seq}`);
    return null;
  }

  async extractMeeting(transcript: string, context?: unknown): Promise<unknown> {
    if (this.mailboxDir) {
      const viaMailbox = await this.mailboxExtract(transcript, context);
      if (viaMailbox !== null) return viaMailbox;
      return this.fixture.extractMeeting(transcript);
    }
    this.extractCalls += 1;
    const delayMs = Number(process.env.VALIDATION_EXTRACTION_DELAY_MS ?? "0") || 0;
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    const matches =
      transcript.includes(HARNESS_MAYA_LINE) && transcript.includes(HARNESS_ARJUN_LINE);
    console.error(
      `[validation-harness] bridge-replay extractMeeting call #${this.extractCalls} injected=${matches && this.injected !== null}`,
    );
    if (!matches || this.injected === null) {
      return this.fixture.extractMeeting(transcript);
    }
    return structuredClone(this.injected);
  }

  async answer(question: string, records: unknown[], context?: string): Promise<unknown> {
    return this.fixture.answer(question, records, context);
  }

  async plan(input: V2PlanInput): Promise<unknown> {
    return this.fixture.plan(input);
  }

  async answerV2(input: V2AnswerInput): Promise<unknown> {
    return this.fixture.answerV2(input);
  }
}

const env = loadEnv();
const deps = buildDeps(env);
const injected = loadBridgeExtraction();
deps.llm = new BridgeReplayLlm(injected);
OfficeRoom.verifier = deps.auth;
OfficeRoom.chatPersist = deps.chat;
const gameServer = createServer(deps);
await gameServer.listen(env.PORT);
console.log(
  `[validation-harness] listening on :${env.PORT} (auth=${env.AUTH_MODE}, extraction=${process.env.VALIDATION_MAILBOX_DIR ? "MAILBOX-BRIDGE" : "BRIDGE-REPLAY"} injected=${injected !== null}, repo=${env.DATABASE_URL ? "postgres" : "in-memory"}, v2=${env.V2_ENABLED})`,
);

const shutdown = (): void => {
  void gameServer
    .gracefullyShutdown(false)
    .catch(() => undefined)
    .finally(() => process.exit(0));
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
