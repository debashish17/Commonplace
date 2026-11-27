/** Deterministic V2-0B baseline evaluation (FixtureLlm only; no live calls). */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildCorpus, buildManifest, buildQuestionSet, corpusHash } from "./corpus.js";
import { runBaselineQuestion } from "./run.js";
import { mean, scoreCase } from "./score.js";
import type { EvalCategory } from "./types.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../..");
const outDir = resolve(root, "docs/benchmarks/v2");
mkdirSync(outDir, { recursive: true });

const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const corpus = buildCorpus();
const { questions, labels } = buildQuestionSet(corpus);
const labelById = new Map(labels.map((l) => [l.id, l]));
const manifest = buildManifest(corpus);

interface CaseRow {
  id: string;
  split: string;
  category: EvalCategory;
  recall: number | null;
  citationIntegrity: boolean;
  fixtureFactMatch: boolean;
  lexicalCoverage: number | null;
  abstentionCorrect: boolean;
  forbiddenHit: boolean;
  abstained: boolean;
  latencyMs: number;
}

const rows: CaseRow[] = [];
const startedAt = new Date().toISOString();
const started = Date.now();
for (const q of questions) {
  const label = labelById.get(q.id);
  if (!label) throw new Error(`missing label for ${q.id}`);
  const t0 = Date.now();
  const run = await runBaselineQuestion(q, corpus);
  const latencyMs = Date.now() - t0;
  const authorised = new Set(
    [
      ...corpus.accounts.filter((a) => a.workspaceId === q.workspaceId).map((a) => a.id),
      ...corpus.projects.filter((p) => p.workspaceId === q.workspaceId).map((p) => p.id),
      ...corpus.milestones.filter((m) => m.workspaceId === q.workspaceId).map((m) => m.id),
      ...corpus.tasks.filter((t) => t.workspaceId === q.workspaceId).map((t) => t.id),
      ...corpus.commitments.filter((c) => c.workspaceId === q.workspaceId).map((c) => c.id),
      ...corpus.meetings.filter((m) => m.workspaceId === q.workspaceId).map((m) => m.id),
    ],
  );
  const score = scoreCase(
    { abstained: run.abstained, answer: run.answer, sourceIds: run.sourceCorpusIds },
    label,
    run.retrievedTop5,
    authorised,
  );
  rows.push({
    id: q.id,
    split: q.split,
    category: q.category,
    recall: score.recall,
    citationIntegrity: score.citationIntegrity,
    fixtureFactMatch: score.factualSupport,
    lexicalCoverage: score.lexicalCoverage,
    abstentionCorrect: score.abstentionCorrect,
    forbiddenHit: score.forbiddenHit,
    abstained: run.abstained,
    latencyMs,
  });
}
const elapsedMs = Date.now() - started;
const latencies = rows.map((r) => r.latencyMs).sort((a, b) => a - b);

function summarize(group: CaseRow[]): {
  count: number;
  answerable: number;
  recall: number | null;
  citationIntegrity: number;
  fixtureFactMatchRate: number;
  factualSupport: null;
  answerableSuccess: null;
  unanswerableAbstain: number;
  clarificationHit: number;
} {
  const answerable = group.filter((r) => r.category !== "abstain_unanswerable" && r.category !== "ambiguous_clarification");
  const unanswerable = group.filter((r) => r.category === "abstain_unanswerable");
  const clarifications = group.filter((r) => r.category === "ambiguous_clarification");
  return {
    count: group.length,
    answerable: answerable.length,
    recall: mean(answerable.map((r) => r.recall)),
    citationIntegrity: answerable.length > 0 ? answerable.filter((r) => r.citationIntegrity).length / answerable.length : 0,
    fixtureFactMatchRate: answerable.length > 0 ? answerable.filter((r) => r.fixtureFactMatch).length / answerable.length : 0,
    factualSupport: null,
    answerableSuccess: null,
    unanswerableAbstain: unanswerable.length > 0 ? unanswerable.filter((r) => r.abstained).length / unanswerable.length : 0,
    clarificationHit: clarifications.length > 0 ? clarifications.filter((r) => r.abstentionCorrect).length / clarifications.length : 0,
  };
}

function byCategory(rows: CaseRow[]): Record<string, { count: number; fixtureFactMatchRate: number; meanRecall: number | null; meanCoverage: number | null }> {
  const out: Record<string, { count: number; fixtureFactMatchRate: number; meanRecall: number | null; meanCoverage: number | null }> = {};
  for (const category of new Set(rows.map((r) => r.category))) {
    const group = rows.filter((r) => r.category === category);
    out[category] = {
      count: group.length,
      fixtureFactMatchRate: group.filter((r) => r.fixtureFactMatch).length / group.length,
      meanRecall: mean(group.map((r) => r.recall)),
      meanCoverage: mean(group.map((r) => r.lexicalCoverage)),
    };
  }
  return out;
}

const baseline = {
  evidenceScope: "CORRECTED development-only evidence; prior holdout was exposed and replaced. Do not tune on held-out results.",
  commit,
  corpusHash: corpusHash(corpus),
  manifestHash: manifest.corpusHash,
  questionsHash: manifest.questionsHash,
  labelsHash: manifest.labelsHash,
  model: "FixtureLlm(fixtureAnswer) deterministic; no live provider",
  scorerVersion: manifest.scorerVersion,
  datasetVersion: manifest.datasetVersion,
  referenceClock: corpus.referenceClock,
  timezone: "UTC",
  startedAt,
  elapsedMs,
  claimSupport: "unverified — requires human judgement",
  scoringScope: "fixtureFactMatch checks ordered literal phrases and citations, not semantic correctness. Factual support and answerable success remain null until judged; paraphrases may fail and extra claims are unverified.",
  splits: {
    dev: summarize(rows.filter((r) => r.split === "dev")),
    "held-out": summarize(rows.filter((r) => r.split === "held-out")),
    all: summarize(rows),
  },
  bySplitCategory: {
    dev: byCategory(rows.filter((r) => r.split === "dev")),
    "held-out": byCategory(rows.filter((r) => r.split === "held-out")),
  },
  latencyMs: { p50: latencies[Math.floor(latencies.length / 2)] ?? 0, p95: latencies[Math.floor(latencies.length * 0.95)] ?? 0, max: latencies[latencies.length - 1] ?? 0 },
  cost: { currency: "USD", amount: 0, note: "deterministic fixture; no paid calls" },
  skipped: { liveGeneration: "unverified — no provider/spend authorization" },
  failures: rows.filter((r) => !r.fixtureFactMatch && r.category !== "abstain_unanswerable" && r.category !== "ambiguous_clarification").slice(0, 20).map((r) => r.id),
  rows,
};
writeFileSync(resolve(outDir, "baseline.json"), JSON.stringify(baseline, null, 2) + "\n");
console.log(`Wrote baseline: ${rows.length} rows in ${elapsedMs}ms; dev fixture match ${baseline.splits.dev.fixtureFactMatchRate}; held-out fixture match ${baseline.splits["held-out"].fixtureFactMatchRate}; semantic quality unverified.`);
