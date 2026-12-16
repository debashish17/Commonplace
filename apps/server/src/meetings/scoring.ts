import {
  spanMatchesTranscript,
  type EvidenceSpan,
  type ExtractionResult,
  type ProposalKind,
} from "@office/shared";
import type { LabelledCase } from "./cases.js";

/**
 * Phase 3 (task 3A.1): field-aware scoring of an extraction against a
 * labelled case. Items are matched greedily by token similarity of their
 * title/text (exact normalised equality first), then each field is scored
 * on the matched pair: kind (suggestion vs decision vs commitment), owner,
 * date, and evidence. A predicted owner/date where gold has none is an
 * *invented* field; an evidence span is valid only when its offsets slice
 * its quote out of the original transcript exactly, and correct when a
 * valid span's quote contacts the gold quote. Counts are published raw;
 * rates are derived by `summarizeScores`, never the other way round.
 */

export interface ItemCounts {
  tp: number;
  fp: number;
  fn: number;
}

export interface CaseScore {
  caseId: string;
  split: LabelledCase["split"];
  items: {
    tasks: ItemCounts;
    commitments: ItemCounts;
    milestoneChanges: ItemCounts;
    decisions: ItemCounts;
  };
  kind: { correct: number; total: number; suggestionAsDecision: number };
  owner: { correct: number; total: number; invented: number; missing: number };
  date: { correct: number; total: number; invented: number; missing: number };
  evidence: { correctItems: number; totalItems: number; validSpans: number; totalSpans: number };
}

export interface ScoreSummary {
  cases: number;
  items: ItemCounts;
  /** Field-aware item F1: a matched item counts once regardless of kind. */
  itemF1: number;
  kindAccuracy: number;
  suggestionAsDecisionRate: number;
  ownerAccuracy: number;
  inventedOwnerRate: number;
  dateAccuracy: number;
  inventedDateRate: number;
  evidenceItemRate: number;
  evidenceSpanValidityRate: number;
}

function normTokens(value: string): Set<string> {
  return new Set(
    value.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(/\s+/).filter(Boolean),
  );
}

function jaccard(a: string, b: string): number {
  const left = normTokens(a);
  const right = normTokens(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) {
    if (right.has(token)) shared += 1;
  }
  return shared / (left.size + right.size - shared);
}

function normText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function sameText(a: string | undefined, b: string | undefined): boolean {
  return normText(a ?? "") === normText(b ?? "");
}

/** Greedy best-match pairing between predicted and expected item texts. */
function matchPairs<P, E>(
  predicted: P[],
  expected: E[],
  predictedText: (p: P) => string,
  expectedText: (e: E) => string,
): Array<{ predicted?: P; expected?: E }> {
  const usedPredicted = new Set<number>();
  const usedExpected = new Set<number>();
  const pairs: Array<{ predicted?: P; expected?: E; score: number }> = [];
  const candidates: Array<{ p: number; e: number; score: number }> = [];
  predicted.forEach((p, pi) => {
    expected.forEach((e, ei) => {
      const exact = normText(predictedText(p)) === normText(expectedText(e));
      const score = exact ? 1 : jaccard(predictedText(p), expectedText(e));
      if (exact || score >= 0.34) candidates.push({ p: pi, e: ei, score });
    });
  });
  candidates.sort((x, y) => y.score - x.score);
  for (const candidate of candidates) {
    if (usedPredicted.has(candidate.p) || usedExpected.has(candidate.e)) continue;
    usedPredicted.add(candidate.p);
    usedExpected.add(candidate.e);
    pairs.push({ predicted: predicted[candidate.p], expected: expected[candidate.e], score: candidate.score });
  }
  predicted.forEach((p, pi) => {
    if (!usedPredicted.has(pi)) pairs.push({ predicted: p, score: 0 });
  });
  expected.forEach((e, ei) => {
    if (!usedExpected.has(ei)) pairs.push({ expected: e, score: 0 });
  });
  return pairs;
}

function counts(pairs: Array<{ predicted?: unknown; expected?: unknown }>): ItemCounts {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  for (const pair of pairs) {
    if (pair.predicted !== undefined && pair.expected !== undefined) tp += 1;
    else if (pair.predicted !== undefined) fp += 1;
    else fn += 1;
  }
  return { tp, fp, fn };
}

function scoreKind(
  score: CaseScore,
  expectedKind: ProposalKind,
  predictedKind: ProposalKind | undefined,
): void {
  score.kind.total += 1;
  const predicted = predictedKind ?? expectedKind;
  if (predicted === expectedKind) score.kind.correct += 1;
  if (expectedKind === "suggestion" && predicted !== "suggestion") {
    score.kind.suggestionAsDecision += 1;
  }
}

function scoreOwner(
  score: CaseScore,
  expected: string | null | undefined,
  predicted: string | undefined,
): void {
  score.owner.total += 1;
  const expectedAbsent = expected === null || expected === undefined;
  if (expectedAbsent && predicted !== undefined) {
    score.owner.invented += 1;
    return;
  }
  if (!expectedAbsent && predicted === undefined) {
    score.owner.missing += 1;
    return;
  }
  if (sameText(expected ?? undefined, predicted)) score.owner.correct += 1;
}

function scoreDate(
  score: CaseScore,
  expected: string | null | undefined,
  predicted: string | undefined,
): void {
  score.date.total += 1;
  const expectedAbsent = expected === null || expected === undefined;
  if (expectedAbsent && predicted === undefined) {
    score.date.correct += 1;
    return;
  }
  if (expectedAbsent && predicted !== undefined) {
    score.date.invented += 1;
    return;
  }
  if (!expectedAbsent && predicted === undefined) {
    score.date.missing += 1;
    return;
  }
  if (expected === predicted) score.date.correct += 1;
}

function scoreEvidence(
  score: CaseScore,
  transcript: string,
  spans: EvidenceSpan[] | undefined,
  expectedQuote: string,
  expectedSpeaker: string | undefined,
): void {
  score.evidence.totalItems += 1;
  for (const span of spans ?? []) {
    score.evidence.totalSpans += 1;
    if (spanMatchesTranscript(transcript, span)) score.evidence.validSpans += 1;
  }
  const expected = normText(expectedQuote);
  const hit = (spans ?? []).some(
    (span) =>
      spanMatchesTranscript(transcript, span) &&
      (normText(span.quote).includes(expected) || expected.includes(normText(span.quote))) &&
      (expectedSpeaker === undefined || span.speaker === undefined || span.speaker === expectedSpeaker),
  );
  if (hit) score.evidence.correctItems += 1;
}

export function scoreExtraction(
  labelled: LabelledCase,
  extraction: ExtractionResult,
  transcript: string,
): CaseScore {
  const score: CaseScore = {
    caseId: labelled.id,
    split: labelled.split,
    items: {
      tasks: { tp: 0, fp: 0, fn: 0 },
      commitments: { tp: 0, fp: 0, fn: 0 },
      milestoneChanges: { tp: 0, fp: 0, fn: 0 },
      decisions: { tp: 0, fp: 0, fn: 0 },
    },
    kind: { correct: 0, total: 0, suggestionAsDecision: 0 },
    owner: { correct: 0, total: 0, invented: 0, missing: 0 },
    date: { correct: 0, total: 0, invented: 0, missing: 0 },
    evidence: { correctItems: 0, totalItems: 0, validSpans: 0, totalSpans: 0 },
  };
  const expected = labelled.expected;

  const taskPairs = matchPairs(
    extraction.tasks,
    expected.tasks,
    (t) => t.title,
    (t) => t.title,
  );
  score.items.tasks = counts(taskPairs);
  for (const pair of taskPairs) {
    if (pair.expected === undefined) {
      if (pair.predicted?.ownerName !== undefined) score.owner.invented += 1;
      if (pair.predicted?.dueDate !== undefined) score.date.invented += 1;
      if (pair.predicted !== undefined) {
        for (const span of pair.predicted.evidence ?? []) {
          score.evidence.totalSpans += 1;
          if (spanMatchesTranscript(transcript, span)) score.evidence.validSpans += 1;
        }
      }
      continue;
    }
    scoreKind(score, pair.expected.kind ?? "decision", pair.predicted?.kind);
    scoreOwner(score, pair.expected.ownerName, pair.predicted?.ownerName);
    scoreDate(score, pair.expected.dueDate, pair.predicted?.dueDate);
    if (pair.predicted !== undefined) {
      scoreEvidence(score, transcript, pair.predicted.evidence, pair.expected.evidenceQuote, pair.expected.speaker);
    }
  }

  const commitmentPairs = matchPairs(
    extraction.commitments,
    expected.commitments,
    (c) => c.text,
    (c) => c.text,
  );
  score.items.commitments = counts(commitmentPairs);
  for (const pair of commitmentPairs) {
    if (pair.expected === undefined) {
      if (pair.predicted?.dueDate !== undefined) score.date.invented += 1;
      if (pair.predicted !== undefined) {
        for (const span of pair.predicted.evidence ?? []) {
          score.evidence.totalSpans += 1;
          if (spanMatchesTranscript(transcript, span)) score.evidence.validSpans += 1;
        }
      }
      continue;
    }
    scoreKind(score, pair.expected.kind ?? "commitment", pair.predicted?.kind);
    scoreDate(score, pair.expected.dueDate, pair.predicted?.dueDate);
    if (pair.predicted !== undefined) {
      scoreEvidence(score, transcript, pair.predicted.evidence, pair.expected.evidenceQuote, pair.expected.speaker);
    }
  }

  const milestonePairs = matchPairs(
    extraction.milestoneChanges,
    expected.milestoneChanges,
    (m) => `${m.projectName} ${m.milestoneName} ${m.newTargetDate}`,
    (m) => `${m.projectName} ${m.milestoneName} ${m.newTargetDate}`,
  );
  score.items.milestoneChanges = counts(milestonePairs);
  for (const pair of milestonePairs) {
    if (pair.expected === undefined) {
      if (pair.predicted !== undefined) score.date.invented += 1;
      continue;
    }
    scoreKind(score, pair.expected.kind ?? "decision", pair.predicted?.kind);
    scoreDate(score, pair.expected.newTargetDate, pair.predicted?.newTargetDate);
    if (pair.predicted !== undefined) {
      scoreEvidence(score, transcript, pair.predicted.evidence, pair.expected.evidenceQuote, pair.expected.speaker);
    }
  }

  const decisionPairs = matchPairs(
    extraction.decisions,
    expected.decisions ?? [],
    (d) => d.text,
    (d) => d,
  );
  score.items.decisions = counts(decisionPairs);

  return score;
}

export function summarizeScores(scores: CaseScore[]): ScoreSummary {
  const items: ItemCounts = { tp: 0, fp: 0, fn: 0 };
  const sum = (pick: (s: CaseScore) => { correct: number; total: number }) => {
    let correct = 0;
    let total = 0;
    for (const s of scores) {
      correct += pick(s).correct;
      total += pick(s).total;
    }
    return { correct, total };
  };
  for (const s of scores) {
    for (const key of ["tasks", "commitments", "milestoneChanges", "decisions"] as const) {
      items.tp += s.items[key].tp;
      items.fp += s.items[key].fp;
      items.fn += s.items[key].fn;
    }
  }
  const kind = sum((s) => s.kind);
  const owner = sum((s) => s.owner);
  const date = sum((s) => s.date);
  let suggestionAsDecision = 0;
  let ownerInvented = 0;
  let dateInvented = 0;
  let evidenceCorrect = 0;
  let evidenceItems = 0;
  let validSpans = 0;
  let totalSpans = 0;
  for (const s of scores) {
    suggestionAsDecision += s.kind.suggestionAsDecision;
    ownerInvented += s.owner.invented;
    dateInvented += s.date.invented;
    evidenceCorrect += s.evidence.correctItems;
    evidenceItems += s.evidence.totalItems;
    validSpans += s.evidence.validSpans;
    totalSpans += s.evidence.totalSpans;
  }
  const precision = items.tp + items.fp === 0 ? 0 : items.tp / (items.tp + items.fp);
  const recall = items.tp + items.fn === 0 ? 0 : items.tp / (items.tp + items.fn);
  const itemF1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  const predictedItems = items.tp + items.fp;
  return {
    cases: scores.length,
    items,
    itemF1,
    kindAccuracy: kind.total === 0 ? 0 : kind.correct / kind.total,
    suggestionAsDecisionRate: kind.total === 0 ? 0 : suggestionAsDecision / kind.total,
    ownerAccuracy: owner.total === 0 ? 0 : owner.correct / owner.total,
    inventedOwnerRate: predictedItems === 0 ? 0 : ownerInvented / predictedItems,
    dateAccuracy: date.total === 0 ? 0 : date.correct / date.total,
    inventedDateRate: predictedItems === 0 ? 0 : dateInvented / predictedItems,
    evidenceItemRate: evidenceItems === 0 ? 0 : evidenceCorrect / evidenceItems,
    evidenceSpanValidityRate: totalSpans === 0 ? 0 : validSpans / totalSpans,
  };
}
