import { expect, it } from "vitest";
import { buildCorpus } from "../../eval/corpus.js";
import { EvalRepo } from "../../eval/repo.js";
import { askV2Question } from "./pipeline.js";

it("preserves planned owner paraphrase alongside a regex-recognized count", async () => {
  const corpus = buildCorpus();
  const actor = corpus.people.find((p) => p.id === "eval-person-07")!;
  const result = await askV2Question({
    repo: new EvalRepo(corpus),
    claims: { workspaceId: actor.workspaceId, userId: actor.id, name: actor.name },
    question: "How many open tasks does Globex CRM have, and who is handling the work?",
    asOf: "2026-12-01",
    llm: {
      extractMeeting: async () => ({}),
      answer: async () => ({}),
      plan: async () => ({ intents: ["count", "owner_lookup"], operations: ["structured_current"], entities: [], limit: 50 }),
      answerV2: async () => ({ assertions: [] }),
    },
  });
  expect(result.kind).toBe("answer");
  if (result.kind !== "answer") throw new Error("expected answer");
  expect(result.answer).toContain("3 open tasks");
  expect(result.answer).toContain("owned by");
});
