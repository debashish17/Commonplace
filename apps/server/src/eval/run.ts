import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { asPerson } from "../access/asPerson.js";
import { embedderFromEnv } from "../ask/embed.js";
import { askOffice } from "../ask/pipeline.js";
import { retrieve } from "../ask/retrieve.js";
import { FIXTURE } from "../llm/llm.js";
import { llmFromEnv } from "../llm/openai.js";
import { buildCases, CATEGORIES, type Case } from "./cases.js";
import { buildCorpus, EVAL_TODAY, EVAL_VERSION, type Corpus } from "./corpus.js";
import { loadCorpus } from "./load.js";
import { scoreCase, summarize, type CaseScore } from "./score.js";

/**
 * Run the evaluation against the LOCAL database:
 *   npx tsx src/eval/run.ts [--llm fixture|live] [--split all|dev|held-out] [--keep]
 * It loads the corpus (replacing the local client records), asks every question as its asker
 * through the real pipeline, scores it, writes docs/rethink/eval/<mode>.{json,md}, then re-seeds
 * the demo office unless --keep. Questions, prompts and answers are written only to that report,
 * which holds synthetic data; nothing is logged.
 */
const root = fileURLToPath(new URL("../../../../", import.meta.url));
if (existsSync(`${root}.env.local`)) process.loadEnvFile(`${root}.env.local`);
const arg = (name: string, d: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : d; };
const mode = arg("llm", "fixture") as "fixture" | "live";
const split = arg("split", "all");
const keep = process.argv.includes("--keep");

function visible(corpus: Corpus, personKey: string): Set<string> {
  const p = corpus.people.find((x) => x.key === personKey)!;
  if (p.role === "guest") return new Set();
  return new Set(corpus.clients.filter((c) => p.role === "admin" || !c.private || c.team.includes(personKey)).map((c) => c.id));
}

async function main() {
  const sql = postgres(process.env.DATABASE_URL!, { onnotice: () => {}, max: 4 });
  const llm = mode === "live" ? llmFromEnv(process.env) : FIXTURE;
  if (mode === "live" && llm.name === "fixture") throw new Error("--llm live needs LLM_BASE_URL, LLM_MODEL and LLM_API_KEY in .env.local");
  const embedder = embedderFromEnv(process.env);
  const corpus = buildCorpus();
  const cases = buildCases(corpus).filter((c) => split === "all" || c.split === split);
  await loadCorpus(sql, corpus);
  const deps = { sql, llm, embedder, today: () => EVAL_TODAY };
  const rows: (CaseScore & { question: string; answer: string; asker: string })[] = [];
  try {
    for (const [i, c] of cases.entries()) {
      const person = corpus.people.find((p) => p.key === c.asker)!;
      const t0 = performance.now();
      const out = await askOffice(deps, person.id, c.question);
      const ms = Math.round(performance.now() - t0);
      const [vector] = await embedder.embed([c.question], "query").catch(() => [null]);
      const hits = await asPerson(sql, person.id, (tx) => retrieve(tx, c.question, vector ? { vector, model: embedder.model } : null));
      const s = scoreCase(c, out, hits.map((h) => h.refId), visible(corpus, c.asker), ms);
      rows.push({ ...s, question: c.question, asker: c.asker, answer: out.none ? "(no record)" : out.claims.map((x) => x.text).join(" | ") });
      process.stdout.write(`\r${i + 1}/${cases.length}`);
    }
  } finally {
    process.stdout.write("\n");
    if (!keep) {
      await sql`delete from public.clients`; await sql`delete from public.search_docs`; await sql`delete from public.brain_pages`; await sql`delete from public.meetings`;
      await sql`delete from auth.users where email like '%@eval.test'`;
    }
    await sql.end();
  }
  if (!keep) execFileSync(process.execPath, [`${root}apps/server/scripts/seed.mjs`], { cwd: root, stdio: "ignore" });
  report(rows, cases, llm.name, embedder.model);
}

function report(rows: (CaseScore & { question: string; answer: string; asker: string })[], cases: Case[], model: string, embedModel: string) {
  const dir = `${root}docs/rethink/eval`; mkdirSync(dir, { recursive: true });
  const bySplit = Object.fromEntries(["dev", "held-out"].map((s) => [s, summarize(rows.filter((r) => r.split === s))]));
  const byCat = Object.fromEntries(["dev", "held-out"].map((s) => [s, Object.fromEntries(CATEGORIES.map((c) => [c, summarize(rows.filter((r) => r.split === s && r.category === c))]))]));
  const meta = { version: EVAL_VERSION, mode, model: mode === "live" ? model : "fixture", embeddings: embedModel, today: EVAL_TODAY, cases: cases.length, ranAt: new Date().toISOString() };
  writeFileSync(`${dir}/${mode}.json`, JSON.stringify({ meta, bySplit, byCat, rows }, null, 1));
  const line = (name: string, s: ReturnType<typeof summarize>) =>
    `| ${name} | ${s.n} | ${s.success} (${s.successPct ?? "-"}%) | ${s.answeredCorrectly}/${s.answerable} | ${s.abstainedCorrectly}/${s.unanswerable} | ${s.recall5 ?? "-"}% (${s.recallCases}) | ${s.citationsOk}/${s.n} | ${s.forbiddenHits} | ${s.unapprovedMentions} | ${s.p50ms ?? "-"} / ${s.p95ms ?? "-"} |`;
  const head = "| | Cases | Correct | Answerable answered correctly | Unanswerable refused | Recall@5 (cases) | Citations valid | Forbidden facts shown | Unapproved dates repeated | Latency p50 / p95 ms |\n|---|---|---|---|---|---|---|---|---|---|";
  const md = [
    `# Ask evaluation: ${mode === "live" ? `live model (${model})` : "fixture (no model)"}`,
    "",
    `Corpus ${EVAL_VERSION}, reference date ${EVAL_TODAY}, embeddings: ${embedModel}. Generated by \`apps/server/src/eval/run.ts\` on ${meta.ranAt.slice(0, 10)}.`,
    "",
    head, ...Object.entries(bySplit).map(([k, s]) => line(k, s)),
    "",
    ...["dev", "held-out"].flatMap((s) => [`## ${s} by category`, "", head, ...CATEGORIES.map((c) => line(c, byCat[s][c])), ""]),
    "## Failures",
    "",
    ...rows.filter((r) => !r.success).map((r) => `- **${r.id}** (${r.asker}): ${r.question}\n  - answer: ${r.answer}${r.recall5 !== null ? `\n  - recall@5: ${r.recall5}` : ""}`),
  ].join("\n");
  writeFileSync(`${dir}/${mode}.md`, md + "\n");
  for (const [k, s] of Object.entries(bySplit)) console.log(k, JSON.stringify(s));
}

await main();
