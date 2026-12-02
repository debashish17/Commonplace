/**
 * Golden V2-vs-old comparison cases over the frozen corpus (fixture
 * correctness, kept separate from held-out tuning). These guard the
 * capabilities the handoff demands; full split numbers live in the
 * AIPanel report and are reproduced by `compareSplit`.
 */
import { describe, expect, it } from "vitest";
import { buildCorpus, buildQuestionSet } from "./corpus.js";
import { runV2Question } from "./v2run.js";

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
