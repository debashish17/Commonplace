/**
 * Golden V2-vs-old comparison cases over the frozen corpus (fixture
 * correctness, kept separate from held-out tuning). These guard the
 * capabilities the handoff demands; full split numbers live in the
 * AIPanel report and are reproduced by `compareSplit`.
 */
import { describe, expect, it } from "vitest";
import { buildCorpus, buildQuestionSet } from "./corpus.js";
import {
  retrievalRow,
  runV2Question,
  summarizeRetrieval,
  type RetrievalCaseRow,
} from "./v2run.js";

const corpus = buildCorpus();
const { questions: questionsForGolden } = buildQuestionSet(corpus);
void questionsForGolden;
function buildCorpusQuestions() {
  return questionsForGolden;
}

describe("V2 over the frozen corpus (golden cases)", () => {
  it("answers multi-project status for an unambiguous project", async () => {
    const question = buildCorpusQuestions().find(
      (q) => q.category === "current_status" && q.split === "dev" && /status of (Globex|Northwind)/i.test(q.question),
    )!;
    expect(question).toBeDefined();
    const run = await runV2Question(question, corpus);
    expect(run.kind).toBe("answer");
    expect(run.answer).toContain("Go-live is 2026-11-22");
    expect(run.sourceCorpusIds.length).toBeGreaterThan(0);
  });

  it("clarifies a bare customer name instead of picking one", async () => {
    const question = buildCorpusQuestions().find((q) => q.category === "ambiguous_clarification")!;
    const run = await runV2Question(question, corpus);
    expect(run.kind).toBe("clarification");
  });

  it("captures actual retrieved evidence (observer), not final citations", async () => {
    const question = buildCorpusQuestions().find(
      (q) => q.category === "current_status" && q.split === "dev" && /status of (Globex|Northwind)/i.test(q.question) && !/owner|changed|history/i.test(q.question),
    )!;
    const run = await runV2Question(question, corpus);
    // Retrieval surfaced the whole resolved project record set…
    expect(run.retrievedAll.length).toBeGreaterThan(run.sourceCorpusIds.length);
    expect(run.retrievedTop5).toEqual(run.retrievedAll.slice(0, 5));
    // …whose top five still carries the cited project+milestone evidence.
    for (const id of run.sourceCorpusIds) {
      expect(run.retrievedTop5).toContain(id);
    }
    // No duplicates in the ranked retrieval list.
    expect(new Set(run.retrievedAll).size).toBe(run.retrievedAll.length);
  });

  it("retrievalRow/summarizeRetrieval publish denominators and separate top-5 from any-rank", () => {
    const label = {
      expectedIntent: "project_status",
      acceptableEvidenceGroups: [["eval-project-01"], ["eval-milestone-01"], ["eval-change-01"]],
    };
    const question = {
      id: "eval-q-test",
      category: "current_status",
    } as never;
    // Change hits only at rank 7: top-5 miss, any-rank hit.
    const retrieved = [
      "eval-project-01", "eval-milestone-01", "eval-task-01",
      "eval-task-02", "eval-task-03", "eval-meeting-001", "eval-change-01",
    ];
    const row = retrievalRow(question, label, retrieved);
    expect(row.groups).toBe(3);
    expect(row.hitAt5).toBe(2);
    expect(row.hitAnyRank).toBe(3);
    expect(row.recallAt5).toBeCloseTo(2 / 3);
    expect(row.groupRanks).toEqual([1, 2, 7]);

    const noGroups: RetrievalCaseRow = {
      questionId: "eval-q-none", category: "abstain_unanswerable",
      expectedIntent: "abstain", groups: 0, hitAt5: 0, hitAnyRank: 0,
      recallAt5: null, recallAnyRank: null, groupRanks: [], retrievedCount: 0,
    };
    const summary = summarizeRetrieval([row, noGroups], "dev");
    expect(summary.cases).toBe(2);
    expect(summary.casesWithGroups).toBe(1);
    expect(summary.groups).toBe(3);
    expect(summary.hitAt5).toBe(2);
    expect(summary.recallAt5Micro).toBeCloseTo(2 / 3);
    expect(summary.meanRecallAt5).toBeCloseTo(2 / 3);
    expect(summary.recallAnyRankMicro).toBe(1);
    expect(summary.fullyRecalledAt5).toBe(0);
    expect(summary.byCategory.current_status?.casesWithGroups).toBe(1);
    expect(summary.byCategory.abstain_unanswerable?.groups).toBe(0);
    expect(summary.byCategory.abstain_unanswerable?.recallAt5Micro).toBeNull();
  });

  it("abstains on CEO and private-note questions", async () => {
    const questions = buildCorpusQuestions().filter(
      (q) => q.category === "abstain_unanswerable",
    );
    expect(questions.length).toBeGreaterThan(0);
    for (const question of questions) {
      const run = await runV2Question(question, corpus);
      expect(run.kind).toBe("abstained");
    }
  });
});
