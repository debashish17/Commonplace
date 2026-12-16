/**
 * Phase 3 live evaluation runner (bounded, Ember-only).
 *
 * Runs the real meeting pipeline (`processMeeting` with the configured
 * MetaLlm) over the labelled cases in `cases.ts` and scores each extraction
 * with `scoring.ts`. Every case is journalled (appended) BEFORE its first
 * provider dispatch, so attempts stay accountable even if the run is
 * interrupted. Results (counts and field scores only — no keys, no prompts)
 * land in `docs/benchmarks/v2/phase3-live-results.json`.
 *
 * Usage (from the repo root):
 *   pnpm --filter @office/server exec tsx src/meetings/live-eval.ts [--split unseen|dev|all]
 * LLM_* values come from the process env, falling back to the repo-root
 * `.env.local` (values are never printed). Aborts unless the configured
 * model is an Ember model. Provider calls: at most 2 per case (the
 * pipeline's own retry), 12 cases by default.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createLlm } from "../llm/factory.js";
import { MetaLlm, transportForModel, type MetaReasoningEffort, type MetaTransport } from "../llm/meta.js";
import { LABELLED_CASES, type LabelledCase } from "./cases.js";
import { processMeeting } from "./pipeline.js";
import { scoreExtraction, summarizeScores, type CaseScore } from "./scoring.js";
import { demoSnapshot } from "./testSnapshot.js";

function loadDotEnvLocal(): Record<string, string> {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, "../../../../.env.local"),
    resolve(process.cwd(), ".env.local"),
  ];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    const values: Record<string, string> = {};
    for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
      if (!match) continue;
      values[match[1]] = match[2].replace(/^["']|["']$/g, "");
    }
    return values;
  }
  return {};
}

function repoRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "../../../..");
}

async function main(): Promise<void> {
  const splitArg = process.argv.find((a) => a.startsWith("--split="))?.split("=")[1] ?? "all";
  if (!["unseen", "dev", "all"].includes(splitArg)) {
    throw new Error(`--split must be unseen, dev or all (got ${splitArg})`);
  }
  const fileEnv = loadDotEnvLocal();
  const pick = (name: string): string | undefined => process.env[name] ?? fileEnv[name];
  const apiKey = pick("LLM_API_KEY");
  const model = pick("LLM_MODEL") ?? "muse-ember-1.1";
  if (!apiKey) {
    throw new Error("LLM_API_KEY is not configured (process env or .env.local); refusing a fixture run labelled as live");
  }
  if (!model.toLowerCase().includes("ember")) {
    throw new Error(`live evaluation is Ember-only; configured model is not Ember (refusing)`);
  }
  const transportRaw = pick("LLM_TRANSPORT");
  const transport: MetaTransport | undefined =
    transportRaw === "responses" || transportRaw === "chat_completions"
      ? transportRaw
      : transportForModel(model);
  const effortRaw = pick("LLM_REASONING_EFFORT");
  const reasoningEffort = (["none", "minimal", "low", "medium", "high", "xhigh", "max"].includes(effortRaw ?? "")
    ? effortRaw
    : undefined) as MetaReasoningEffort | undefined;

  const llm = createLlm({
    apiKey,
    baseURL: pick("LLM_BASE_URL"),
    model,
    transport,
    reasoningEffort,
  });
  if (!(llm instanceof MetaLlm)) {
    throw new Error("configured client is not the Meta adapter; refusing to label this live");
  }

  const cases: LabelledCase[] = LABELLED_CASES.filter(
    (c) => splitArg === "all" || c.split === splitArg,
  );
  const root = repoRoot();
  const journalPath = resolve(root, "docs/benchmarks/v2/phase3-live-journal.jsonl");
  const resultsPath = resolve(root, "docs/benchmarks/v2/phase3-live-results.json");

  const scores: CaseScore[] = [];
  const caseResults: Array<Record<string, unknown>> = [];
  // Merge with any previous split's artifact so per-split runs accumulate
  // into one combined evidence file instead of overwriting each other.
  const priorCases: Array<Record<string, unknown>> = (() => {
    try {
      const prior = JSON.parse(readFileSync(resultsPath, "utf8")) as { cases?: Array<Record<string, unknown>> };
      return Array.isArray(prior.cases) ? prior.cases : [];
    } catch {
      return [];
    }
  })();
  const writeResults = () => {
    const byId = new Map<string, Record<string, unknown>>();
    for (const prior of priorCases) byId.set(String(prior["caseId"]), prior);
    for (const result of caseResults) byId.set(String(result["caseId"]), result);
    const merged = [...byId.values()];
    const mergedScores = merged
      .map((c) => c["score"])
      .filter((s): s is CaseScore => s !== null && s !== undefined);
    writeFileSync(
      resultsPath,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          model,
          transport: llm.transport,
          reasoningEffort: reasoningEffort ?? (llm.transport === "responses" ? "max" : "low"),
          split: splitArg,
          casesRun: merged.length,
          transportAttempts: merged.reduce((sum, c) => sum + Number(c["attempts"] ?? 0), 0),
          totalUsage: llm.totalUsage,
          summary: summarizeScores(scores),
          mergedSummary: summarizeScores(mergedScores),
          cases: merged,
        },
        null,
        2,
      ) + "\n",
    );
  };

  for (const labelled of cases) {
    // Journal BEFORE dispatch: this case's provider attempts are now spent
    // whether or not the run finishes.
    appendFileSync(
      journalPath,
      JSON.stringify({
        ts: new Date().toISOString(),
        event: "pre-dispatch",
        caseId: labelled.id,
        split: labelled.split,
        model,
      }) + "\n",
    );
    const before = llm.transportAttempts;
    let fallback = true;
    let extraction = null as Awaited<ReturnType<typeof processMeeting>>["extraction"] | null;
    let changes: Awaited<ReturnType<typeof processMeeting>>["changes"] = [];
    try {
      const result = await processMeeting({
        llm,
        transcript: labelled.transcript,
        context: { zoneId: "acme_room" },
        snapshot: demoSnapshot(),
      });
      extraction = result.extraction;
      changes = result.changes;
      fallback = result.fallback;
    } catch (error) {
      console.error(`case ${labelled.id} failed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
    const attempts = llm.transportAttempts - before;
    if (extraction !== null) {
      scores.push(scoreExtraction(labelled, extraction, labelled.transcript));
    }
    caseResults.push({
      caseId: labelled.id,
      split: labelled.split,
      attempts,
      fallback,
      extraction: extraction === null
        ? null
        : {
            decisions: extraction.decisions.map((d) => d.text),
            tasks: extraction.tasks.map((t) => ({
              title: t.title,
              ownerName: t.ownerName ?? null,
              dueDate: t.dueDate ?? null,
              action: t.action,
              kind: t.kind ?? null,
              unresolvedFields: t.unresolvedFields ?? [],
              evidenceQuotes: (t.evidence ?? []).map((s) => s.quote),
            })),
            commitments: extraction.commitments.map((c) => ({
              text: c.text,
              accountName: c.accountName,
              dueDate: c.dueDate ?? null,
              kind: c.kind ?? null,
            })),
            milestoneChanges: extraction.milestoneChanges.map((m) => ({
              projectName: m.projectName,
              milestoneName: m.milestoneName,
              newTargetDate: m.newTargetDate,
              kind: m.kind ?? null,
            })),
          },
      proposals: changes.map((c) => ({
        type: c.type,
        kind: c.kind ?? null,
        needsReview: c.needsReview,
        unresolvedFields: c.unresolvedFields ?? [],
        conflictsWith: c.conflictsWith ?? [],
        evidenceValid: (c.evidence ?? []).every(
          (s) => s.start !== undefined && labelled.transcript.slice(s.start, s.end) === s.quote,
        ),
        hasEvidence: (c.evidence ?? []).length > 0,
      })),
      score: scores[scores.length - 1] ?? null,
    });
    writeResults();
    console.log(
      `case ${labelled.id}: attempts=${attempts} fallback=${fallback} proposals=${changes.length}`,
    );
  }
  writeResults();
  console.log(JSON.stringify(summarizeScores(scores), null, 2));
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "live evaluation failed");
  process.exit(1);
});
