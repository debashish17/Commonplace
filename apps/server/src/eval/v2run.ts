/**
 * Old-vs-V2 comparison on the frozen corpus (fixture correctness only;
 * no model quality claim). Development and held-out splits are scored
 * separately. The old pipeline runs `askQuestion` + `retrieveForAsk`;
 * V2 runs `askV2Question` over the same corpus with meetings ingested
 * as statement evidence.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AuthClaims } from "@office/shared";
import { askV2Question } from "../ask/v2/pipeline.js";
import { resetContexts } from "../ask/v2/context.js";
import { createInMemoryMemoryStore, type MemoryStore } from "../memory/store.js";
import { ingestMeeting } from "../retrieval/compare.js";
import { buildCorpus, buildManifest, buildQuestionSet } from "./corpus.js";
import { EvalRepo, toUuid } from "./repo.js";
import { evidenceGroupRecall, scoreCase, type ScoredOutput } from "./score.js";
import {
  EVAL_REFERENCE_CLOCK,
  type EvalCategory,
  type EvalCorpus,
  type EvalQuestion,
  type EvalSplit,
} from "./types.js";
import { runBaselineQuestion } from "./run.js";

export interface V2Run {
  questionId: string;
  kind: string;
  answer: string;
  /** Cited corpus IDs (mapped back from adapter UUIDs). */
  sourceCorpusIds: string[];
  /**
   * Actual authorised evidence retrieved before answer rendering,
   * captured via the pipeline's optional observer (corpus IDs in rank
   * order, deduped). This is retrieval, not final citations: later
   * stages may cite a subset (or add typed refs) — never conflated.
   */
  retrievedAll: string[];
  /** First five of `retrievedAll` (the Recall@5 numerator input). */
  retrievedTop5: string[];
  ms: number;
}

export async function ingestCorpus(corpus: EvalCorpus, claims: AuthClaims): Promise<MemoryStore> {
  const store = createInMemoryMemoryStore();
  // Meetings get explicit meeting→project links where the corpus marks
  // them; statement grounding requires a linked project (no room-based
  // guessing at query time).
  for (const p of corpus.projects.filter((x) => x.workspaceId === claims.workspaceId)) {
    await store.registerSource!(claims, "project", toUuid(p.id));
  }
  for (const meeting of corpus.meetings.filter((m) => m.workspaceId === claims.workspaceId)) {
    const docs = await ingestMeeting(claims, store, {
      workspaceId: claims.workspaceId,
      meeting: {
        id: toUuid(meeting.id),
        zoneId: meeting.zoneId,
        startedAt: Date.parse(meeting.occurredAt),
        transcript: meeting.transcript,
        summary: meeting.summary,
        decisions: meeting.decisions.map((text) => ({ text })),
      } as never,
    });
    void docs;
    for (const pid of meeting.linkedProjectIds) {
      await store.addLink!(claims, {
        workspaceId: claims.workspaceId,
        meetingId: toUuid(meeting.id),
        entityKind: "project",
        entityId: toUuid(pid),
        confidence: "explicit",
        source: "record-link",
      });
    }
  }
  return store;
}

export async function runV2Question(
  question: EvalQuestion,
  corpus = buildCorpus(),
): Promise<V2Run> {
  const repo = new EvalRepo(corpus);
  const actor = corpus.people.find((p) => p.id === question.actorId);
  const claims: AuthClaims = {
    userId: question.actorId,
    name: actor?.name ?? question.actorId,
    workspaceId: question.workspaceId,
  };
  const store = await ingestCorpus(corpus, claims);
  const t0 = Date.now();
  let retrievedAll: string[] = [];
  const result = await askV2Question({
    repo,
    store,
    claims,
    question: question.question,
    asOf: EVAL_REFERENCE_CLOCK.slice(0, 10),
    timezone: question.timezone,
    priorTurns: question.priorTurns,
    now: Date.parse(EVAL_REFERENCE_CLOCK),
    onRetrievedEvidence: (event) => {
      retrievedAll = event.evidence.map((e) => repo.toCorpusId(e.sourceId) ?? e.sourceId);
    },
  });
  const sourceCorpusIds =
    result.kind === "clarification" || result.kind === "abstained"
      ? []
      : result.claims.flatMap((c) =>
          c.evidence.map((e) => repo.toCorpusId(e.sourceId) ?? e.sourceId),
        );
  return {
    questionId: question.id,
    kind: result.kind,
    answer: result.kind === "clarification" ? result.question : result.answer,
    sourceCorpusIds,
    retrievedAll,
    retrievedTop5: retrievedAll.slice(0, 5),
    ms: Date.now() - t0,
  };
}

/**
 * Per-case retrieval measurement from the observer-captured ranked
 * evidence. Recall uses the frozen scorer's `evidenceGroupRecall`
 * unchanged; the any-rank variant applies the same function at a
 * larger k (master plan §5: report larger-k coverage separately), so
 * a top-5 cutoff miss is distinguishable from evidence never retrieved.
 * IDs/ranks/counts only — no question, answer or record content.
 */
export interface RetrievalCaseRow {
  questionId: string;
  category: EvalCategory;
  expectedIntent: string;
  /** Labelled evidence groups (recall denominator per case). */
  groups: number;
  hitAt5: number;
  hitAnyRank: number;
  /** Frozen-scorer recall@5; null when the case has no groups. */
  recallAt5: number | null;
  recallAnyRank: number | null;
  /** 1-based rank of each group's first hit in the full ranked list; null = absent. */
  groupRanks: Array<number | null>;
  retrievedCount: number;
}

export function retrievalRow(
  question: EvalQuestion,
  label: { expectedIntent: string; acceptableEvidenceGroups: string[][] },
  retrievedAll: string[],
): RetrievalCaseRow {
  const retrievedTop5 = retrievedAll.slice(0, 5);
  const groupRanks = label.acceptableEvidenceGroups.map((group) => {
    let best: number | null = null;
    for (const id of group) {
      const idx = retrievedAll.indexOf(id);
      if (idx >= 0 && (best === null || idx + 1 < best)) best = idx + 1;
    }
    return best;
  });
  return {
    questionId: question.id,
    category: question.category,
    expectedIntent: label.expectedIntent,
    groups: label.acceptableEvidenceGroups.length,
    hitAt5: groupRanks.filter((r) => r !== null && r <= 5).length,
    hitAnyRank: groupRanks.filter((r) => r !== null).length,
    recallAt5: evidenceGroupRecall(retrievedTop5, label.acceptableEvidenceGroups),
    recallAnyRank: evidenceGroupRecall(retrievedAll, label.acceptableEvidenceGroups),
    groupRanks,
    retrievedCount: retrievedAll.length,
  };
}

export interface RetrievalSummaryRow {
  /** All cases in the group (including no-group abstain/clarification). */
  cases: number;
  /** Cases with at least one labelled group — the recall case denominator. */
  casesWithGroups: number;
  /** Total labelled groups — the micro recall denominator. */
  groups: number;
  hitAt5: number;
  /** hitAt5 / groups (null when groups = 0). */
  recallAt5Micro: number | null;
  /** Mean per-case recall@5 over casesWithGroups (null when none). */
  meanRecallAt5: number | null;
  hitAnyRank: number;
  recallAnyRankMicro: number | null;
  meanRecallAnyRank: number | null;
  /** Cases with every group hit within top 5. */
  fullyRecalledAt5: number;
}

export interface V2RetrievalSummary extends RetrievalSummaryRow {
  split: EvalSplit;
  byCategory: Partial<Record<EvalCategory, RetrievalSummaryRow>>;
  byIntent: Record<string, RetrievalSummaryRow>;
}

function summarizeRows(rows: RetrievalCaseRow[]): RetrievalSummaryRow {
  const withGroups = rows.filter((r) => r.groups > 0);
  const groups = rows.reduce((a, r) => a + r.groups, 0);
  const hitAt5 = rows.reduce((a, r) => a + r.hitAt5, 0);
  const hitAnyRank = rows.reduce((a, r) => a + r.hitAnyRank, 0);
  const meanOf = (vals: Array<number | null>): number | null => {
    const nums = vals.filter((v): v is number => v !== null);
    return nums.length ? nums.reduce((a, v) => a + v, 0) / nums.length : null;
  };
  return {
    cases: rows.length,
    casesWithGroups: withGroups.length,
    groups,
    hitAt5,
    recallAt5Micro: groups > 0 ? hitAt5 / groups : null,
    meanRecallAt5: meanOf(withGroups.map((r) => r.recallAt5)),
    hitAnyRank,
    recallAnyRankMicro: groups > 0 ? hitAnyRank / groups : null,
    meanRecallAnyRank: meanOf(withGroups.map((r) => r.recallAnyRank)),
    fullyRecalledAt5: withGroups.filter((r) => r.recallAt5 === 1).length,
  };
}

/** Aggregate retrieval rows overall, per frozen category and per expected intent. */
export function summarizeRetrieval(
  rows: RetrievalCaseRow[],
  split: EvalSplit,
): V2RetrievalSummary {
  const byCategory: Partial<Record<EvalCategory, RetrievalSummaryRow>> = {};
  for (const category of [...new Set(rows.map((r) => r.category))]) {
    byCategory[category] = summarizeRows(rows.filter((r) => r.category === category));
  }
  const byIntent: Record<string, RetrievalSummaryRow> = {};
  for (const intent of [...new Set(rows.map((r) => r.expectedIntent))]) {
    byIntent[intent] = summarizeRows(rows.filter((r) => r.expectedIntent === intent));
  }
  return { split, ...summarizeRows(rows), byCategory, byIntent };
}

/**
 * Run the existing V2 runner over one split and measure retrieval from
 * the observer. The 2C.3 measurement entry point calls this for the
 * dev split only; held-out data is not consulted for this measurement.
 */
export async function measureV2Retrieval(
  split: EvalSplit,
  corpus = buildCorpus(),
): Promise<{ summary: V2RetrievalSummary; rows: RetrievalCaseRow[] }> {
  resetContexts();
  const { questions, labels } = buildQuestionSet(corpus);
  const labelOf = new Map(labels.map((l) => [l.id, l]));
  const rows: RetrievalCaseRow[] = [];
  for (const question of questions.filter((q) => q.split === split)) {
    const label = labelOf.get(question.id)!;
    const run = await runV2Question(question, corpus);
    rows.push(retrievalRow(question, label, run.retrievedAll));
  }
  return { summary: summarizeRetrieval(rows, split), rows };
}

export interface SplitComparison {
  split: EvalSplit;
  total: number;
  old: { answered: number; abstentionCorrect: number; supported: number; citationIntegrity: number; meanLexical: number };
  v2: { answered: number; abstentionCorrect: number; supported: number; citationIntegrity: number; meanLexical: number; clarificationCorrect: number; retrieval: V2RetrievalSummary };
  meanMsOld: number;
  meanMsV2: number;
}

function mean(values: number[]): number {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

export async function compareSplit(
  split: EvalSplit,
  corpus = buildCorpus(),
): Promise<SplitComparison> {
  const { questions, labels } = buildQuestionSet(corpus);
  const labelOf = new Map(labels.map((l) => [l.id, l]));
  const inSplit = questions.filter((q) => q.split === split);
  const oldScores = [];
  const v2Scores = [];
  const oldMs: number[] = [];
  const v2Ms: number[] = [];
  let oldAnswered = 0, oldAbst = 0, oldSup = 0, oldInt = 0;
  let v2Answered = 0, v2Abst = 0, v2Sup = 0, v2Int = 0, v2Clar = 0;
  const retrievalRows: RetrievalCaseRow[] = [];
  const oldLex: number[] = [], v2Lex: number[] = [];

  for (const question of inSplit) {
    const label = labelOf.get(question.id)!;
    const authorised = new Set(corpusIdsInWorkspace(corpus, question.workspaceId));
    // Old pipeline.
    const t0 = Date.now();
    const oldRun = await runBaselineQuestion(question, corpus);
    oldMs.push(Date.now() - t0);
    const oldOutput: ScoredOutput = { abstained: oldRun.abstained, answer: oldRun.answer, sourceIds: oldRun.sourceCorpusIds };
    const oldScore = scoreCase(oldOutput, label, oldRun.retrievedTop5, authorised);
    oldScores.push(oldScore);
    if (!oldRun.abstained) oldAnswered += 1;
    if (oldScore.abstentionCorrect) oldAbst += 1;
    if (oldScore.factualSupport) oldSup += 1;
    if (oldScore.citationIntegrity) oldInt += 1;
    if (oldScore.lexicalCoverage !== null) oldLex.push(oldScore.lexicalCoverage);
    // V2 pipeline (kind-aware scoring: clarification is a success kind).
    const v2Run = await runV2Question(question, corpus);
    v2Ms.push(v2Run.ms);
    const v2Output: ScoredOutput = {
      abstained: v2Run.kind === "abstained",
      answer: v2Run.answer,
      sourceIds: v2Run.sourceCorpusIds,
    };
    retrievalRows.push(retrievalRow(question, label, v2Run.retrievedAll));
    const v2Score = scoreCase(v2Output, label, v2Run.retrievedTop5, authorised);
    v2Scores.push(v2Score);
    const expectsClarify = label.expectedAnswerKind === "clarification";
    const expectsAbstain = label.expectedAnswerKind === "abstain";
    if (expectsClarify) {
      if (v2Run.kind === "clarification") v2Clar += 1;
    } else if (expectsAbstain) {
      if (v2Run.kind === "abstained") v2Abst += 1;
    } else {
      if (v2Run.kind === "answer" || v2Run.kind === "partial") v2Answered += 1;
    }
    if (v2Score.factualSupport) v2Sup += 1;
    if (v2Score.citationIntegrity) v2Int += 1;
    if (v2Score.lexicalCoverage !== null) v2Lex.push(v2Score.lexicalCoverage);
  }

  return {
    split,
    total: inSplit.length,
    old: {
      answered: oldAnswered,
      abstentionCorrect: oldAbst,
      supported: oldSup,
      citationIntegrity: oldInt,
      meanLexical: mean(oldLex),
    },
    v2: {
      answered: v2Answered,
      abstentionCorrect: v2Abst,
      supported: v2Sup,
      citationIntegrity: v2Int,
      meanLexical: mean(v2Lex),
      clarificationCorrect: v2Clar,
      retrieval: summarizeRetrieval(retrievalRows, split),
    },
    meanMsOld: mean(oldMs),
    meanMsV2: mean(v2Ms),
  };
}

/**
 * Dev-split retrieval measurement entry point (2C.3):
 *   pnpm --filter @office/server exec tsx src/eval/v2run.ts
 * Runs the existing V2 runner over the dev split only (held-out is
 * not consulted), zero provider calls, and writes the evidence
 * artifact with IDs/ranks/counts only — no workspace content.
 */
async function main(): Promise<void> {
  const corpus = buildCorpus();
  const manifest = buildManifest(corpus);
  let headCommit = "unknown";
  try {
    headCommit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    // artifact records "unknown" rather than failing the measurement
  }
  const startedAt = new Date().toISOString();
  const { summary, rows } = await measureV2Retrieval("dev", corpus);
  const here = dirname(fileURLToPath(import.meta.url));
  const outDir = resolve(here, "../../../../docs/benchmarks/v2");
  mkdirSync(outDir, { recursive: true });
  const artifact = {
    measurement: "V2 retrieval Recall@5 from actual authorised ranked evidence (optional observer, pre-rendering); dev split only",
    split: "dev",
    heldOutConsulted: false,
    providerCalls: 0,
    headCommit,
    startedAt,
    corpusHash: manifest.corpusHash,
    questionsHash: manifest.questionsHash,
    labelsHash: manifest.labelsHash,
    scorerVersion: manifest.scorerVersion,
    datasetVersion: manifest.datasetVersion,
    referenceClock: manifest.referenceClock,
    definition:
      "retrievedAll = observer-captured authorised evidence in retrieval order before claim building/rendering (not final citations); recall@5 applies the frozen scorer's evidenceGroupRecall to its first five; any-rank applies the same function to the full list as a larger-k diagnostic (master plan section 5).",
    summary,
    rows,
  };
  writeFileSync(resolve(outDir, "retrieval-dev.json"), JSON.stringify(artifact, null, 2) + "\n");
  console.log(JSON.stringify({ split: summary.split, cases: summary.cases, casesWithGroups: summary.casesWithGroups, groups: summary.groups, hitAt5: summary.hitAt5, recallAt5Micro: summary.recallAt5Micro, meanRecallAt5: summary.meanRecallAt5, hitAnyRank: summary.hitAnyRank, recallAnyRankMicro: summary.recallAnyRankMicro }));
}

if (process.argv[1]?.endsWith("v2run.ts") || process.argv[1]?.endsWith("v2run.js")) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

function corpusIdsInWorkspace(corpus: EvalCorpus, workspaceId: string): string[] {
  return [
    ...corpus.accounts, ...corpus.projects, ...corpus.milestones,
    ...corpus.tasks, ...corpus.commitments, ...corpus.meetings, ...corpus.changes,
  ].filter((x) => x.workspaceId === workspaceId).map((x) => x.id);
}
