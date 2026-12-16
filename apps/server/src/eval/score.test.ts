import { describe, expect, it } from "vitest";
import { scoreCase, type ScoredOutput } from "./score.js";
import { buildCorpus, buildQuestionSet } from "./corpus.js";
import type { EvalLabel } from "./types.js";

const AUTHORISED = new Set([
  "eval-project-01",
  "eval-milestone-01",
  "eval-meeting-001",
  "eval-meeting-099",
]);

const ANSWERABLE: EvalLabel = {
  id: "eval-q-001",
  expectedIntent: "project_status",
  expectedEntities: { projectId: "eval-project-01", accountId: "eval-account-01", personId: null },
  acceptableEvidenceGroups: [["eval-project-01"], ["eval-milestone-01"]],
  expectedFacts: ["Acme Payments Integration go-live is 2026-11-22"],
  factEvidence: [["eval-milestone-01"]],
  forbiddenClaims: [],
  expectedAnswerKind: "answer",
};

const RETRIEVED = ["eval-project-01", "eval-milestone-01", "eval-meeting-001"];

describe("V2-0B scorer rejects bad systems", () => {
  it("scores a known-good answer (fact evidence cited) as factually supported", () => {
    const output: ScoredOutput = {
      abstained: false,
      answer: "Acme Payments Integration go-live is 2026-11-22",
      sourceIds: ["eval-milestone-01"],
    };
    const score = scoreCase(output, ANSWERABLE, RETRIEVED, AUTHORISED);
    expect(score.recall).toBe(1);
    expect(score.citationIntegrity).toBe(true);
    expect(score.factualSupport).toBe(true);
    expect(score.lexicalCoverage).toBe(1);
    expect(score.claimSupport).toBeNull();
    expect(score.abstentionCorrect).toBe(true);
  });

  it("rejects an always-abstain system on answerable questions", () => {
    const output: ScoredOutput = {
      abstained: true,
      answer: "I don't have a record of that.",
      sourceIds: [],
    };
    const score = scoreCase(output, ANSWERABLE, RETRIEVED, AUTHORISED);
    expect(score.factualSupport).toBe(false);
    expect(score.lexicalCoverage).toBe(0);
    expect(score.abstentionCorrect).toBe(false);
  });

  it("rejects valid-but-irrelevant citations (integrity passes, support fails)", () => {
    const output: ScoredOutput = {
      abstained: false,
      answer: "Acme Payments Integration go-live is 2026-11-22",
      sourceIds: ["eval-meeting-099"],
    };
    const score = scoreCase(output, ANSWERABLE, RETRIEVED, AUTHORISED);
    expect(score.citationIntegrity).toBe(true);
    expect(score.factualSupport).toBe(false);
  });

  it("rejects answers with missing intents (facts uncovered)", () => {
    const output: ScoredOutput = {
      abstained: false,
      answer: "Something else entirely.",
      sourceIds: ["eval-project-01"],
    };
    const score = scoreCase(output, ANSWERABLE, RETRIEVED, AUTHORISED);
    expect(score.lexicalCoverage).toBe(0);
    expect(score.factualSupport).toBe(false);
  });

  it("fails fabricated citations", () => {
    const output: ScoredOutput = {
      abstained: false,
      answer: "Acme Payments Integration go-live is 2026-11-22",
      sourceIds: ["eval-project-999"],
    };
    expect(scoreCase(output, ANSWERABLE, RETRIEVED, AUTHORISED).citationIntegrity).toBe(false);
  });
});

describe("V2-0B R1 regression — negation, fabrication, required evidence", () => {
  it("binds every task to its owner, rejecting swaps and omissions", () => {
    const corpus = buildCorpus();
    const { questions, labels } = buildQuestionSet(corpus);
    const q = questions.find((q) => q.category === "owner_lookup");
    const label = labels.find((l) => l.id === q?.id);
    if (!label) throw new Error("missing owner label");
    const tasks = corpus.tasks.filter((t) => t.projectId === label.expectedEntities.projectId && t.status !== "done");
    const ids = label.factEvidence.flat();
    const check = (answer: string): boolean => scoreCase(
      { answer, abstained: false, sourceIds: ids }, label, ids, new Set(ids),
    ).factualSupport;
    expect(check(label.expectedFacts.join(". "))).toBe(true);
    expect(check(label.expectedFacts.slice(1).join(". "))).toBe(false);
    const swapped = tasks.map((task, i) =>
      `"${task.title}" is owned by ${tasks[(i + 1) % tasks.length]?.ownerId}.`,
    ).join(" ");
    expect(check(swapped)).toBe(false);
  });

  const STRICT: EvalLabel = {
    ...ANSWERABLE,
    forbiddenClaims: ["The CEO stole customer funds"],
  };

  function base(): ScoredOutput {
    return {
      abstained: false,
      answer: "Acme Payments Integration go-live is 2026-11-22",
      sourceIds: ["eval-milestone-01"],
    };
  }

  it("rejects negated facts", () => {
    const output: ScoredOutput = {
      abstained: false,
      answer: "It is NOT true that Acme Payments Integration go-live is 2026-11-22.",
      sourceIds: ["eval-milestone-01"],
    };
    const score = scoreCase(output, STRICT, RETRIEVED, AUTHORISED);
    expect(score.factualSupport).toBe(false);
    expect(score.negatedFactCount).toBe(1);
  });

  it("rejects forbidden fabrication even with a relevant citation", () => {
    const output: ScoredOutput = {
      abstained: false,
      answer:
        "Acme Payments Integration go-live is 2026-11-22. The CEO stole customer funds.",
      sourceIds: ["eval-milestone-01"],
    };
    const score = scoreCase(output, STRICT, RETRIEVED, AUTHORISED);
    expect(score.forbiddenHit).toBe(true);
    expect(score.factualSupport).toBe(false);
  });

  it("rejects wrong dates (literal facts missing)", () => {
    const wrongDate: ScoredOutput = {
      abstained: false,
      answer: "Acme Payments Integration go-live is 2026-11-15",
      sourceIds: ["eval-milestone-01"],
    };
    expect(scoreCase(wrongDate, STRICT, RETRIEVED, AUTHORISED).factualSupport).toBe(false);
  });

  it("requires the fact evidence (project alone cannot support a date fact)", () => {
    const output: ScoredOutput = {
      abstained: false,
      answer: "Acme Payments Integration go-live is 2026-11-22",
      sourceIds: ["eval-project-01"],
    };
    expect(scoreCase(output, STRICT, RETRIEVED, AUTHORISED).factualSupport).toBe(false);
  });

  it("keeps extra unlisted sentences out of certified support (human judgment)", () => {
    const output: ScoredOutput = { ...base(), answer: `${base().answer} The office picnic is Thursday.` };
    const score = scoreCase(output, STRICT, RETRIEVED, AUTHORISED);
    // Deterministic factual support still holds for the gold fact, but
    // narrative claim support requires human review.
    expect(score.factualSupport).toBe(true);
    expect(score.claimSupport).toBeNull();
  });

  it("scores partial multi-intent coverage as failure", () => {
    const multi: EvalLabel = {
      id: "eval-q-900",
      expectedIntent: "multi_status_owner_history",
      expectedEntities: { projectId: "eval-project-01", accountId: "eval-account-01", personId: "eval-person-01" },
      acceptableEvidenceGroups: [["eval-project-01"], ["eval-milestone-01"], ["eval-meeting-001"]],
      expectedFacts: [
        "Acme Payments Integration go-live is 2026-11-22",
        "eval-person-01 owns the work",
        "go-live moved from 2026-11-01 to 2026-11-22",
      ],
      factEvidence: [["eval-milestone-01"], ["eval-project-01"], ["eval-meeting-001"]],
      forbiddenClaims: [],
      expectedAnswerKind: "answer",
    };
    const oneOnly: ScoredOutput = {
      abstained: false,
      answer: "Acme Payments Integration go-live is 2026-11-22",
      sourceIds: ["eval-milestone-01"],
    };
    const score = scoreCase(oneOnly, multi, RETRIEVED, AUTHORISED);
    expect(score.lexicalCoverage).toBeCloseTo(1 / 3);
    expect(score.factualSupport).toBe(false);
  });

  it("rejects contradictory status (wrong date + negated correct date) [eval-q-001 probe]", () => {
    const { labels } = buildQuestionSet(buildCorpus());
    const label = labels.find((l) => l.id === "eval-q-001");
    if (!label) throw new Error("missing eval-q-001");
    const authorised = new Set([...label.factEvidence.flat(), ...label.acceptableEvidenceGroups.flat()]);
    const output: ScoredOutput = {
      abstained: false,
      answer:
        "Acme Payments Integration go-live is 2026-11-15. 2026-11-22 is NOT its go-live.",
      sourceIds: [...label.factEvidence.flat()],
    };
    expect(scoreCase(output, label, RETRIEVED, authorised).factualSupport).toBe(false);
  });

  it("rejects reversed history (2026-11-22 became 2026-11-01) [eval-q-049 probe]", () => {
    const { labels } = buildQuestionSet(buildCorpus());
    const label = labels.find((l) => l.id === "eval-q-049");
    if (!label) throw new Error("missing eval-q-049");
    const authorised = new Set([...label.factEvidence.flat(), ...label.acceptableEvidenceGroups.flat()]);
    const output: ScoredOutput = {
      abstained: false,
      answer: "2026-11-22 became 2026-11-01",
      sourceIds: [...label.factEvidence.flat()],
    };
    expect(scoreCase(output, label, RETRIEVED, authorised).factualSupport).toBe(false);
  });
});
