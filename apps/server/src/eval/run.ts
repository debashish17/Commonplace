/** Baseline runner over the frozen corpus (existing Ask interfaces only). */
import type { AuthClaims } from "@office/shared";
import { askQuestion } from "../ask/pipeline.js";
import { classifyQuestion } from "../ask/classify.js";
import { retrieveForAsk } from "../ask/retrieve.js";
import { FixtureLlm } from "../llm/fixture.js";
import { fixtureAnswer } from "../ask/fixtureAnswer.js";
import { buildCorpus } from "./corpus.js";
import { EvalRepo } from "./repo.js";
import type { EvalQuestion } from "./types.js";

export interface BaselineRun {
  questionId: string;
  answer: string;
  abstained: boolean;
  /** Cited corpus IDs (mapped back from adapter UUIDs; unknown → as-is). */
  sourceCorpusIds: string[];
  /** Retrieved corpus IDs, top five (retrieval denominator). */
  retrievedTop5: string[];
}

export async function runBaselineQuestion(
  question: EvalQuestion,
  corpus = buildCorpus(),
): Promise<BaselineRun> {
  const repo = new EvalRepo(corpus);
  const actor = corpus.people.find((p) => p.id === question.actorId);
  const claims: AuthClaims = {
    userId: question.actorId,
    name: actor?.name ?? question.actorId,
    workspaceId: question.workspaceId,
  };
  const [projects, accounts] = await Promise.all([repo.projects(claims), repo.accounts(claims)]);
  const classified = classifyQuestion(question.question, {
    projects: projects.map((p) => ({ id: p.id, name: p.name })),
    accounts: accounts.map((a) => ({ id: a.id, name: a.name })),
  });
  const retrieved = await retrieveForAsk(repo, claims, question.actorId, classified);
  const retrievedTop5 = retrieved.slice(0, 5).map((r) => repo.toCorpusId(r.id) ?? r.id);
  const llm = new FixtureLlm(fixtureAnswer);
  const result = await askQuestion({ repo, claims, userId: question.actorId, question: question.question, llm });
  const sourceCorpusIds = result.sources.map((s) => repo.toCorpusId(s.id) ?? s.id);
  return {
    questionId: question.id,
    answer: result.answer,
    abstained: result.abstained,
    sourceCorpusIds,
    retrievedTop5,
  };
}
