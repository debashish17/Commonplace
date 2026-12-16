// Offline reviewer replay. Never calls a model or changes saved live artifacts.
import { readFile } from "node:fs/promises";
import { buildCorpus, buildQuestionSet } from "../../../apps/server/src/eval/corpus.js";
import { EvalRepo } from "../../../apps/server/src/eval/repo.js";
import { compareSplit, ingestCorpus, runV2Question } from "../../../apps/server/src/eval/v2run.js";
import { scoreCase } from "../../../apps/server/src/eval/score.js";
import { askV2Question } from "../../../apps/server/src/ask/v2/pipeline.js";
import { resetContexts } from "../../../apps/server/src/ask/v2/context.js";

for (const split of ["dev", "held-out"] as const) console.log(JSON.stringify(await compareSplit(split)));
const artifact = process.argv.includes("--retest") ? "./meta-live-retest-results.json" : "./meta-live-results.json";
const saved = JSON.parse(await readFile(new URL(artifact, import.meta.url), "utf8"));
const corpus = buildCorpus();
const repo = new EvalRepo(corpus);
// Diagnostic only: do not change gold, official scores, or product responses.
const { questions, labels } = buildQuestionSet(corpus);
const recovered = { dev: 0, "held-out": 0 };
for (const q of questions) {
  const run = await runV2Question(q, corpus);
  const label = labels.find((l) => l.id === q.id)!;
  const authorized = new Set([...corpus.accounts, ...corpus.projects, ...corpus.milestones, ...corpus.tasks, ...corpus.commitments, ...corpus.meetings, ...corpus.changes].filter((x) => x.workspaceId === q.workspaceId).map((x) => x.id));
  const output = { abstained: run.kind === "abstained", answer: run.answer, sourceIds: run.sourceCorpusIds };
  const raw = scoreCase(output, label, [], authorized);
  let namesAsIds = run.answer;
  for (const person of corpus.people.filter((p) => p.workspaceId === q.workspaceId)) namesAsIds = namesAsIds.replaceAll(person.name, person.id);
  if (!raw.factualSupport && scoreCase({ ...output, answer: namesAsIds }, label, [], authorized).factualSupport) recovered[q.split]++;
}
console.log(JSON.stringify({ diagnosticNameSubstitutionRecovered: recovered }));
for (const row of saved.records) {
  const third = [9, 12].includes(row.id);
  const first = [1, 2, 7, 8].includes(row.id);
  const claims = { workspaceId: third ? "ws-eval-03" : first ? "ws-eval-01" : "ws-eval-02", userId: third ? "eval-person-11" : first ? "eval-person-01" : "eval-person-07", name: "Reviewer" };
  const store = await ingestCorpus(corpus, claims);
  const input = { repo, store, claims, question: row.question, now: Date.parse("2026-12-01T12:00:00Z"), priorTurns: row.id === 6 ? ["What changed for Globex CRM?"] : [] };
  resetContexts();
  if (row.id === 6) await askV2Question({ ...input, question: "What changed for Globex CRM?", priorTurns: [] });
  const baseline = await askV2Question(input);
  resetContexts();
  if (row.id === 6) await askV2Question({ ...input, question: "What changed for Globex CRM?", priorTurns: [] });
  const plans = row.trace.filter((t: {stage: string}) => t.stage === "plan");
  const assertions = row.trace.filter((t: {stage: string}) => t.stage === "assertions");
  let p = 0, a = 0;
  const result = await askV2Question({ ...input, llm: {
    extractMeeting: async () => ({}), answer: async () => ({}),
    plan: async () => structuredClone(plans[Math.min(p++, plans.length - 1)]?.result ?? {}),
    answerV2: async () => structuredClone(assertions[Math.min(a++, assertions.length - 1)]?.result ?? {assertions: []}),
  } });
  console.log(JSON.stringify({ id: row.id, differsFromFallback: JSON.stringify(result) !== JSON.stringify(baseline), result }));
}
