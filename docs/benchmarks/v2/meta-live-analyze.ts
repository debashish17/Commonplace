import { readFile, writeFile } from "node:fs/promises";
import { AskPlan, V2Assertions } from "../../../packages/shared/src/index.js";
import { buildCorpus } from "../../../apps/server/src/eval/corpus.js";
import { EvalRepo } from "../../../apps/server/src/eval/repo.js";
import { ingestCorpus } from "../../../apps/server/src/eval/v2run.js";
import { askV2Question } from "../../../apps/server/src/ask/v2/pipeline.js";
import { resetContexts, clearContext } from "../../../apps/server/src/ask/v2/context.js";
import { resolvePlan } from "../../../apps/server/src/ask/v2/plan.js";

const data = JSON.parse(await readFile(new URL("./meta-live-results.json", import.meta.url), "utf8"));
const corpus = buildCorpus(); const repo = new EvalRepo(corpus);
resetContexts();
const summary = [];
for (const row of data.records) {
  const third = [9, 12].includes(row.id); const first = [1, 2, 7, 8].includes(row.id);
  const claims = { workspaceId: third ? "ws-eval-03" : first ? "ws-eval-01" : "ws-eval-02", userId: third ? "eval-person-11" : first ? "eval-person-01" : "eval-person-07", name: "Reviewer" };
  if (row.id !== 6) clearContext(claims.userId, claims.workspaceId);
  const store = await ingestCorpus(corpus, claims);
  const baseline = await askV2Question({ repo, store, claims, question: row.question, now: Date.parse("2026-12-01T12:00:00Z"), priorTurns: row.id === 6 ? ["What changed for Globex CRM?"] : [] });
  const plans = row.trace.filter((t: {stage:string}) => t.stage === "plan").map((t: { result: unknown }) => {
    const parsed = AskPlan.safeParse(t.result);
    return parsed.success ? { valid: true, ...resolvePlan(parsed.data) } : { valid: false };
  });
  const assertions = row.trace.filter((t: {stage:string}) => t.stage === "assertions").map((t: { result: unknown }) => {
    const parsed = V2Assertions.safeParse(t.result);
    return parsed.success ? { valid: true, assertions: parsed.data.assertions } : { valid: false };
  });
  summary.push({ id: row.id, question: row.question, response: row.response, ms: row.ms,
    sameAsDeterministic: JSON.stringify(baseline) === JSON.stringify(row.response), plans, assertions });
}
await writeFile(new URL("./meta-live-analysis.json", import.meta.url), JSON.stringify(summary, null, 2));
for (const row of summary) console.log(JSON.stringify({ id: row.id, answer: row.response.answer ?? row.response.question, sameAsDeterministic: row.sameAsDeterministic, planIntents: row.plans.map((p: {intents?:string[]}) => p.intents), assertionCounts: row.assertions.map((a: {assertions?:unknown[]}) => a.assertions?.length) }));
