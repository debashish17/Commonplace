import { expect, it } from "vitest";
import { buildCorpus } from "../../eval/corpus.js";
import { EvalRepo, toUuid } from "../../eval/repo.js";
import { askV2Question } from "./pipeline.js";

it("renders an accepted model fact with exactly its supporting claims", async () => {
  const corpus = buildCorpus();
  const repo = new EvalRepo(corpus);
  const actor = corpus.people.find((p) => p.workspaceId === "ws-eval-01")!;
  const input = {
    repo, claims: { workspaceId: actor.workspaceId, userId: actor.id, name: actor.name },
    question: "Compare Acme Payments Integration and Acme Billing Portal status",
  };
  const initial = await askV2Question(input);
  expect(initial.kind).toBe("answer");
  if (initial.kind !== "answer") throw new Error("Expected answer");
  const source = initial.claims.flatMap((c) => c.evidence).find((e) => e.sourceType === "milestone" && e.sourceId === toUuid("eval-milestone-01"))!;
  expect(source).toBeDefined();
  const evidence = initial.claims.find((c) => c.evidence.some((e) => e.sourceId === source.sourceId))!.evidence;
  const result = await askV2Question({ ...input, llm: {
    extractMeeting: async () => ({}), answer: async () => ({}),
    answerV2: async () => ({ assertions: [{
      kind: "date", subjectKind: "milestone", subjectId: source.sourceId,
      value: "2026-11-22", evidence: evidence.map(({ sourceType, sourceId, revision }) => ({ sourceType, sourceId, revision })),
    }] }),
  } });
  expect(result.kind).toBe("answer");
  if (result.kind !== "answer") throw new Error("Expected answer");
  expect(result.answer).toBe("Acme Payments Integration Go-live is 2026-11-22");
  expect(result.claims).toHaveLength(1);
  expect(result.claims[0]?.text).toBe(result.answer);
  expect(result.claims[0]?.evidence.map((e) => e.sourceId)).toEqual(evidence.map((e) => e.sourceId));
});
