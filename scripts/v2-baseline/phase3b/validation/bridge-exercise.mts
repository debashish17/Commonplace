// V2-3B live validation — one-shot bridge exercise (LOCAL, owner machine).
//
// Spawns bridge-agent.mts as a stdio child (the private one-shot bridge),
// forwards the product meeting pipeline's extractMeeting calls to it over
// JSON-lines, and runs the REAL processMeeting pipeline (Zod validation,
// evidence grounding, conflict mapping) over the exact synthetic
// two-speaker transcript the cloud preflight browsers will emit:
//
//   Maya: I suggest we move the Acme go-live to December 5, 2026.
//   Arjun: Confirmed. The Acme go-live moves to December 12, 2026.
//
// The bridge agent enforces the cap (max 2 extract dispatches, Ember only,
// local key only); this exercise refuses to dispatch anything unless
// invoked with --live. No key, prompt or credential is printed or written.
// Outputs (synthetic data only):
//   --out             exercise result JSON (attempts, usage, changes summary)
//   --extraction-out  the final raw extraction the pipeline accepted
//                     (transferred into the sandbox as the labelled
//                     bridge-replay injection for the UI preflight)
//   --journal         pre-dispatch journal (lengths/hashes/counts only)
//
// Usage (repo root):
//   node --import ./apps/server/node_modules/tsx/dist/loader.mjs \
//     scripts/v2-baseline/phase3b/validation/bridge-exercise.mts --live
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { LlmClient, MeetingContext } from "../../../../apps/server/src/llm/types.js";
import { processMeeting } from "../../../../apps/server/src/meetings/pipeline.js";
import { demoSnapshot } from "../../../../apps/server/src/meetings/testSnapshot.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../../..");

export const SYNTHETIC_TRANSCRIPT = [
  "Maya: I suggest we move the Acme go-live to December 5, 2026.",
  "Arjun: Confirmed. The Acme go-live moves to December 12, 2026.",
].join("\n");

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : undefined;
}

const outPath = resolve(
  argValue("--out") ?? join(repoRoot, "docs/benchmarks/v2/phase3b-validation/bridge-exercise.json"),
);
const extractionPath = resolve(
  argValue("--extraction-out") ??
    join(repoRoot, "docs/benchmarks/v2/phase3b-validation/bridge-extraction.json"),
);
const journalPath = resolve(
  argValue("--journal") ?? join(repoRoot, "docs/benchmarks/v2/phase3b-validation/bridge-journal.jsonl"),
);
mkdirSync(dirname(outPath), { recursive: true });

const result: Record<string, unknown> = {
  startedAt: new Date().toISOString(),
  task: "V2-3B live validation — one-shot Meta bridge exercise (synthetic transcript only)",
  liveFlag: process.argv.includes("--live"),
  model: "muse-ember-1.1 (forced family check in bridge agent; exact configured value not recorded)",
  transcript: SYNTHETIC_TRANSCRIPT,
  classification: "not-run",
};

async function writeAndExit(code: number): Promise<never> {
  result.finishedAt = new Date().toISOString();
  writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
  console.log(
    JSON.stringify({
      out: outPath,
      extractionOut: extractionPath,
      classification: result["classification"],
      bridgeCalls: result["bridgeCalls"],
      transportAttempts: result["transportAttempts"],
      fallback: result["fallback"],
    }),
  );
  process.exit(code);
}

if (!process.argv.includes("--live")) {
  result["classification"] = "refused-not-live-flag";
  result["note"] = "Re-run with --live to dispatch. No provider call was made.";
  await writeAndExit(2);
}

const t0 = Date.now();
let child: ChildProcessWithoutNullStreams | null = null;
const pending = new Map<number, (value: Record<string, unknown>) => void>();
let nextId = 0;
const bridgeResponses: Record<string, unknown>[] = [];
let lastRawExtraction: unknown = null;

try {
  child = spawn(
    process.execPath,
    [
      "--import",
      "./apps/server/node_modules/tsx/dist/loader.mjs",
      "scripts/v2-baseline/phase3b/validation/bridge-agent.mts",
      "--max-calls",
      "2",
      "--journal",
      journalPath,
    ],
    { cwd: repoRoot, stdio: ["pipe", "pipe", "pipe"] },
  );
  child.stderr.on("data", (d) => process.stderr.write(String(d)));
  const rl = createInterface({ input: child.stdout });
  rl.on("line", (line) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    bridgeResponses.push(msg);
    const id = Number(msg["id"] ?? -1);
    pending.get(id)?.(msg);
    pending.delete(id);
  });

  const bridgeExtract = async (transcript: string, context: MeetingContext) => {
    nextId += 1;
    const id = nextId;
    const response = new Promise<Record<string, unknown>>((resolvePromise, rejectPromise) => {
      pending.set(id, resolvePromise);
      setTimeout(() => rejectPromise(new Error("bridge response timeout")), 180_000).unref?.();
    });
    child?.stdin.write(`${JSON.stringify({ id, op: "extractMeeting", transcript, context })}\n`);
    const msg = await response;
    if (msg["ok"] !== true) {
      throw new Error(`bridge refused/failed (${String(msg["errorKind"] ?? "unknown")})`);
    }
    lastRawExtraction = msg["result"];
    return msg["result"];
  };

  const forwardingLlm: LlmClient = {
    extractMeeting: (transcript, context) => bridgeExtract(transcript, context),
    // The bridge deliberately refuses every other op: no arbitrary relay.
    answer: async () => {
      throw new Error("bridge: answer op refused");
    },
  };

  const processed = await processMeeting({
    llm: forwardingLlm,
    transcript: SYNTHETIC_TRANSCRIPT,
    context: { zoneId: "project_room" },
    snapshot: demoSnapshot(),
  });

  result["elapsedMs"] = Date.now() - t0;
  result["bridgeCalls"] = bridgeResponses.filter((r) => r["callIndex"] !== undefined).length;
  result["transportAttempts"] = bridgeResponses.reduce(
    (sum, r) => sum + Number(r["transportAttempts"] ?? 0),
    0,
  );
  const lastUsage = [...bridgeResponses].reverse().find((r) => r["totalUsage"] !== undefined);
  result["totalUsage"] = lastUsage?.["totalUsage"] ?? null;
  result["fallback"] = processed.fallback;
  result["changes"] = processed.changes.map((c) => ({
    type: c.type,
    kind: c.kind ?? null,
    needsReview: c.needsReview,
    unresolvedFields: c.unresolvedFields ?? [],
    conflictsWith: c.conflictsWith ?? [],
    evidenceValid: (c.evidence ?? []).every(
      (s) => s.start !== undefined && SYNTHETIC_TRANSCRIPT.slice(s.start, s.end) === s.quote,
    ),
    hasEvidence: (c.evidence ?? []).length > 0,
    after: (c as { after?: Record<string, unknown> }).after ?? null,
  }));
  result["extractionSummary"] = {
    summary: processed.extraction.summary,
    milestoneChanges: processed.extraction.milestoneChanges.map((m) => ({
      projectName: m.projectName,
      milestoneName: m.milestoneName,
      newTargetDate: m.newTargetDate,
      kind: m.kind ?? null,
    })),
    decisions: processed.extraction.decisions.map((d) => d.text),
    tasks: processed.extraction.tasks.map((t) => t.title),
    commitments: processed.extraction.commitments.map((c) => c.text),
  };
  const evidenceOk = result["changes"].length > 0 &&
    (result["changes"] as Array<Record<string, unknown>>).every((c) => c["evidenceValid"] === true);
  result["classification"] =
    processed.fallback === false && evidenceOk ? "bridge-live-pass" : "bridge-live-partial";
  if (lastRawExtraction !== null) {
    writeFileSync(extractionPath, `${JSON.stringify(lastRawExtraction, null, 2)}\n`);
  } else {
    result["extractionFileWritten"] = false;
  }
  child.stdin.end();
  await new Promise((r) => setTimeout(r, 1500));
  await writeAndExit(result["classification"] === "bridge-live-pass" ? 0 : 1);
} catch (error) {
  result["harnessError"] = String(error instanceof Error ? error.message : error).slice(0, 500);
  result["elapsedMs"] = Date.now() - t0;
  result["bridgeCalls"] = bridgeResponses.length;
  result["classification"] = "bridge-live-error";
  try {
    child?.stdin.end();
  } catch { /* ignore */ }
  await writeAndExit(2);
}
