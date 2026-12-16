import { buildCorpus } from "../../../apps/server/src/eval/corpus.js";
import { EvalRepo, toUuid } from "../../../apps/server/src/eval/repo.js";
import { askV2Question } from "../../../apps/server/src/ask/v2/pipeline.js";

const input = {
  repo: new EvalRepo(buildCorpus()),
  claims: { workspaceId: "ws-eval-02", userId: "eval-person-07", name: "Tom" },
  question: "status and owners and counts for Globex CRM",
};
const baseline = await askV2Question(input);
const result = await askV2Question({ ...input, llm: {
  extractMeeting: async () => ({}), answer: async () => ({}),
  answerV2: async () => ({ assertions: [{
    kind: "count", subjectKind: "project", subjectId: toUuid("eval-project-05"), value: 3,
    evidence: [{ sourceType: "project", sourceId: toUuid("eval-project-05"), revision: 1 }],
  }] }),
} });
console.log(JSON.stringify({ baseline, result }, null, 2));
const wrongCitation = await askV2Question({
  repo: new EvalRepo(buildCorpus()),
  claims: { workspaceId: "ws-eval-01", userId: "eval-person-01", name: "Maya" },
  question: "Compare Acme Payments Integration and Acme Billing Portal status",
  llm: {
    extractMeeting: async () => ({}), answer: async () => ({}),
    answerV2: async () => ({ assertions: [1, 3].map((n) => ({
      kind: "date", subjectKind: "milestone", subjectId: toUuid(`eval-milestone-0${n}`),
      value: "2026-11-22", evidence: [
        { sourceType: "project", sourceId: toUuid(`eval-project-0${n}`), revision: 1 },
        { sourceType: "milestone", sourceId: toUuid("eval-milestone-03"), revision: 1 },
      ],
    })) }),
  },
});
console.log(JSON.stringify({ wrongCitation }, null, 2));
const oneOwner = await askV2Question({ ...input, llm: {
  extractMeeting: async () => ({}), answer: async () => ({}),
  answerV2: async () => ({ assertions: [
    { kind: "date", subjectKind: "milestone", subjectId: toUuid("eval-milestone-05"), value: "2026-11-22", evidence: [
      { sourceType: "project", sourceId: toUuid("eval-project-05"), revision: 1 },
      { sourceType: "milestone", sourceId: toUuid("eval-milestone-05"), revision: 1 },
    ] },
    { kind: "count", subjectKind: "project", subjectId: toUuid("eval-project-05"), value: 3, evidence: [
      { sourceType: "project", sourceId: toUuid("eval-project-05"), revision: 1 },
    ] },
    { kind: "owner", subjectKind: "task", subjectId: toUuid("eval-task-13"), ownerId: "eval-person-07", evidence: [
      { sourceType: "task", sourceId: toUuid("eval-task-13"), revision: 1 },
    ] },
  ] }),
} });
console.log(JSON.stringify({ oneOwner }, null, 2));
