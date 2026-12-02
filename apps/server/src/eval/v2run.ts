/**
 * Old-vs-V2 comparison on the frozen corpus (fixture correctness only;
 * no model quality claim). Development and held-out splits are scored
 * separately. The old pipeline runs `askQuestion` + `retrieveForAsk`;
 * V2 runs `askV2Question` over the same corpus with meetings ingested
 * as statement evidence.
 */
import type { AuthClaims } from "@office/shared";
import { askV2Question } from "../ask/v2/pipeline.js";
import { createInMemoryMemoryStore, type MemoryStore } from "../memory/store.js";
import { ingestMeeting } from "../retrieval/compare.js";
import { buildCorpus, buildQuestionSet } from "./corpus.js";
import { EvalRepo, toUuid } from "./repo.js";
import { scoreCase, type ScoredOutput } from "./score.js";
import { EVAL_REFERENCE_CLOCK, type EvalCorpus, type EvalQuestion, type EvalSplit } from "./types.js";
import { runBaselineQuestion } from "./run.js";

export interface V2Run {
  questionId: string;
  kind: string;
  answer: string;
  /** Cited corpus IDs (mapped back from adapter UUIDs). */
  sourceCorpusIds: string[];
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
  const result = await askV2Question({
    repo,
    store,
    claims,
    question: question.question,
    asOf: EVAL_REFERENCE_CLOCK.slice(0, 10),
    timezone: question.timezone,
    priorTurns: question.priorTurns,
    now: Date.parse(EVAL_REFERENCE_CLOCK),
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
    ms: Date.now() - t0,
  };
}

export interface SplitComparison {
  split: EvalSplit;
  total: number;
  old: { answered: number; abstentionCorrect: number; supported: number; citationIntegrity: number; meanLexical: number };
  v2: { answered: number; abstentionCorrect: number; supported: number; citationIntegrity: number; meanLexical: number; clarificationCorrect: number };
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
    const v2Score = scoreCase(v2Output, label, [], authorised);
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
    },
    meanMsOld: mean(oldMs),
    meanMsV2: mean(v2Ms),
  };
}

function corpusIdsInWorkspace(corpus: EvalCorpus, workspaceId: string): string[] {
  return [
    ...corpus.accounts, ...corpus.projects, ...corpus.milestones,
    ...corpus.tasks, ...corpus.commitments, ...corpus.meetings, ...corpus.changes,
  ].filter((x) => x.workspaceId === workspaceId).map((x) => x.id);
}
