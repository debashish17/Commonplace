// V2-3B.3 automatic-handoff harness — isolated server boot.
// Runs ONLY inside the Docker Cloud sandbox checkout, spawned by
// browser-handoff.mjs. It is never imported by product code and must
// never be deployed. Identical to the 3B.1 approval-server except the
// injected extraction sleeps briefly so the end-to-review processing
// window (drain, peer notices, simultaneous second End) is observable.
//
// Stage separation (the whole point of this harness):
//   * SIMULATED extraction: the LlmClient below returns ONE canned,
//     labelled extraction response for the harness transcript (Maya's
//     suggested 2026-12-05 vs Arjun's confirmed 2026-12-12). No provider
//     is contacted; the $20 Meta budget is not verified as unspent and no
//     credential may be transferred into the sandbox, so live extraction
//     is blocked for this task (see the report's budget reconciliation).
//   * REAL everything else: real buildDeps/createServer, real HTTP routes,
//     real meeting pipeline (Zod validation, evidence grounding, conflict
//     mapping), real caption buffer + live: session save, real approval
//     records. Ask plan/answerV2 delegate unchanged to FixtureLlm with the
//     product fixtureAnswer, exactly as a keyless product server behaves.
// Env arrives from the harness spawn env (dev auth, V2 on, in-memory repo,
// throwaway loopback LiveKit config, empty LLM key). Nothing secret is
// printed; the LiveKit secret exists only in the spawned process env.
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

class InjectedExtractionLlm implements LlmClient {
  private readonly fixture = new FixtureLlm(fixtureAnswer);
  private extractCalls = 0;

  async extractMeeting(transcript: string): Promise<unknown> {
    this.extractCalls += 1;
    // Counts only on stderr: never transcript text, never prompts.
    console.error(`[handoff-harness] simulated extractMeeting call #${this.extractCalls}`);
    // Hold the processing window open so both End controls, the peer
    // ending notice, and the simultaneous-end coalescing are exercised.
    await new Promise((resolve) => setTimeout(resolve, 8000));
    if (!transcript.includes(HARNESS_MAYA_LINE) || !transcript.includes(HARNESS_ARJUN_LINE)) {
      // Any other transcript keeps the product fixture behaviour: invent nothing.
      return this.fixture.extractMeeting(transcript);
    }
    return {
      summary:
        "SIMULATED extraction (harness-injected, not a model): Maya suggested moving the Acme go-live to December 5, 2026; Arjun confirmed December 12, 2026.",
      decisions: [],
      tasks: [],
      commitments: [],
      milestoneChanges: [
        {
          projectName: "Acme Payments Integration",
          milestoneName: "Go-live",
          newTargetDate: "2026-12-05",
          kind: "suggestion",
          evidence: [{ quote: HARNESS_MAYA_LINE, speaker: "Maya" }],
        },
        {
          projectName: "Acme Payments Integration",
          milestoneName: "Go-live",
          newTargetDate: "2026-12-12",
          kind: "decision",
          evidence: [{ quote: HARNESS_ARJUN_LINE, speaker: "Arjun" }],
        },
      ],
    };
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
deps.llm = new InjectedExtractionLlm();
OfficeRoom.verifier = deps.auth;
OfficeRoom.chatPersist = deps.chat;
const gameServer = createServer(deps);
await gameServer.listen(env.PORT);
console.log(
  `[handoff-harness] listening on :${env.PORT} (auth=${env.AUTH_MODE}, extraction=SIMULATED-INJECTED+DELAYED, repo=${env.DATABASE_URL ? "postgres" : "in-memory"}, v2=${env.V2_ENABLED})`,
);

const shutdown = (): void => {
  void gameServer
    .gracefullyShutdown(false)
    .catch(() => undefined)
    .finally(() => process.exit(0));
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
