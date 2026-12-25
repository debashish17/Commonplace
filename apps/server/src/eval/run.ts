import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { checkExtraction, type AskResponse, type TranscriptLine } from "@office/shared";
import { homeOffice } from "../access/offices.js";
import { embedderFromEnv, type Embedder } from "../ask/embed.js";
import { askOffice } from "../ask/pipeline.js";
import type { Hit } from "../ask/retrieve.js";
import { runAgent } from "../agent/agent.js";
import { FIXTURE, isFixture, metered, type LlmClient, type Usage } from "../llm/llm.js";
import { llmFromEnv } from "../llm/openai.js";
import { extractMeeting } from "../meetings/extract.js";
import { RETRY_AFTER_MS } from "../meetings/queue.js";
import { MeetingRecorder } from "../meetings/recorder.js";
import { ADA_KINDS, ADA_VERSION, adaCases } from "./ada.js";
import { buildCases, CATEGORIES } from "./cases.js";
import { buildCorpus, EVAL_TODAY, EVAL_VERSION, type Corpus } from "./corpus.js";
import { HARD_CATEGORIES, HARD_VERSION, hardCases, hid, HARD_CLIENTS, loadHard } from "./hard.js";
import { loadCorpus } from "./load.js";
import { NOTES_CASES, NOTES_OFFICE, NOTES_VERSION, type NotesCase } from "./meetings.js";
import { REASON_CLIENTS, REASONS_VERSION, reasonCases, scoreReason, summarizeReasons, type ReasonScore } from "./reasons.js";
import { scoreCase, summarize } from "./score.js";
import { scoreAda, summarizeAda, type AdaScore } from "./scoreAda.js";
import { scoreHard, summarizeHard } from "./scoreHard.js";
import { scoreNotes, summarizeNotes, type Filed } from "./scoreNotes.js";

/**
 * Run the evaluation against the LOCAL database:
 *   npx tsx src/eval/run.ts [--llm fixture|live] [--set all|first|hard|reasons|ada|notes|heard] [--split all|dev|held-out] [--keep]
 * "first" is 120 questions that name their client; "hard" is 69 that do not make it easy; "reasons"
 * is 22 that ask why, each put to the Ask box and to Ada; "ada" is 28 requests to the agent;
 * "notes" is 26 meetings (no database), and "heard" the same meetings spoken aloud, as Chrome heard
 * them (hear.ts). Everything is asked as its asker through the real pipeline.
 * It replaces the local client records and re-seeds the demo office afterwards, unless --keep.
 * Reports go to docs/rethink/eval/; they hold synthetic data only, and nothing else is logged.
 */
const root = fileURLToPath(new URL("../../../../", import.meta.url));
if (existsSync(`${root}.env.local`)) process.loadEnvFile(`${root}.env.local`);
const arg = (name: string, d: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : d; };
const mode = arg("llm", "fixture") as "fixture" | "live";
const set = arg("set", "all");
const split = arg("split", "all");
const keep = process.argv.includes("--keep");
const SPLITS = ["dev", "held-out"] as const;
const inSplit = <T extends { split: string }>(cases: T[]) => cases.filter((c) => split === "all" || c.split === split);
const progress = (i: number, n: number) => process.stdout.write(`\r${i}/${n}${i === n ? "\n" : ""}`);

function visible(corpus: Corpus, personKey: string): Set<string> {
  const p = corpus.people.find((x) => x.key === personKey)!;
  if (p.role === "guest") return new Set();
  return new Set([...corpus.clients.filter((c) => p.role === "admin" || !c.private || c.team.includes(personKey)).map((c) => c.id), ...[...HARD_CLIENTS, ...REASON_CLIENTS].map((c) => hid(c.key))]);
}

type Asked = { out: AskResponse; hits: readonly Hit[]; ms: number };
async function ask(deps: { sql: postgres.Sql; llm: LlmClient; embedder: Embedder }, personId: string, question: string): Promise<Asked> {
  let hits: readonly Hit[] = [];
  const t0 = performance.now();
  const out = await askOffice({ ...deps, today: () => EVAL_TODAY, onHits: (h) => { hits = h; } }, personId, question);
  return { out, hits, ms: Math.round(performance.now() - t0) };
}
const answerOf = (out: AskResponse) => (out.options.length ? `(asks which: ${out.options.map((o) => o.label).join("; ")})` : out.none ? "(no record)" : out.claims.map((x) => x.text).join(" | "));

async function questions(llm: LlmClient, usage: Usage): Promise<void> {
  const sql = postgres(process.env.DATABASE_URL!, { onnotice: () => {}, max: 4 });
  const embedder = embedderFromEnv(process.env);
  const corpus = buildCorpus();
  const deps = { sql, llm, embedder };
  const idOf = (key: string) => corpus.people.find((p) => p.key === key)!.id;
  try {
    await loadCorpus(sql, corpus);
    if (set === "all" || set === "first") {
      const cases = inSplit(buildCases(corpus));
      const rows = [];
      const before = { ...usage };
      for (const [i, c] of cases.entries()) {
        const { out, hits, ms } = await ask(deps, idOf(c.asker), c.question);
        // The five best records; a waiting change shown beside its record is not one of them.
        const top = hits.filter((h) => h.kind !== "change").map((h) => h.refId);
        rows.push({ ...scoreCase(c, out, top, visible(corpus, c.asker), ms), question: c.question, asker: c.asker, answer: answerOf(out) });
        progress(i + 1, cases.length);
      }
      const line = (name: string, s: ReturnType<typeof summarize>) =>
        `| ${name} | ${s.n} | ${s.success} (${s.successPct ?? "-"}%) | ${s.answeredCorrectly}/${s.answerable} | ${s.abstainedCorrectly}/${s.unanswerable} | ${s.recall5 ?? "-"}% (${s.recallCases}) | ${s.citationsOk}/${s.n} | ${s.forbiddenHits} | ${s.unapprovedMentions} | ${s.p50ms ?? "-"} / ${s.p95ms ?? "-"} |`;
      write("", "Ask evaluation", `Corpus ${EVAL_VERSION}`, embedder.model, rows, summarize, CATEGORIES,
        "| | Cases | Correct | Answerable answered correctly | Unanswerable refused | Recall@5 (cases) | Citations valid | Forbidden facts shown | Waiting or refused dates mentioned | Latency p50 / p95 ms |\n|---|---|---|---|---|---|---|---|---|---|", line, spent(before, usage, rows.length));
    }
    if (set !== "first") await loadHard(sql, corpus);
    if (set === "all" || set === "ada") await ada(deps, corpus, usage);
    if (set === "all" || set === "hard") {
      const cases = inSplit(hardCases(corpus));
      const rows = [];
      const before = { ...usage };
      for (const [i, c] of cases.entries()) {
        const { out, hits, ms } = await ask(deps, idOf(c.asker), c.question);
        rows.push({ ...scoreHard(c, out, hits.map((h) => h.refId), visible(corpus, c.asker), ms), question: c.question, asker: c.asker, answer: answerOf(out) });
        progress(i + 1, cases.length);
      }
      const line = (name: string, s: ReturnType<typeof summarizeHard>) =>
        `| ${name} | ${s.n} | ${s.success} (${s.successPct ?? "-"}%) | ${s.found ?? "-"}% | ${s.asked} | ${s.noRecord} | ${s.citationsOk}/${s.n} | ${s.forbiddenHits} | ${s.p50ms ?? "-"} / ${s.p95ms ?? "-"} |`;
      write("hard-", "Harder questions", `Corpus ${EVAL_VERSION} and ${HARD_VERSION}`, embedder.model, rows, summarizeHard, HARD_CATEGORIES,
        "| | Cases | Correct | Evidence found | Asked back | No record | Citations valid | Forbidden facts shown | Latency p50 / p95 ms |\n|---|---|---|---|---|---|---|---|---|", line, spent(before, usage, rows.length));
    }
    // Last: its clients would change what the other questions find.
    if (set === "all" || set === "reasons") {
      await loadHard(sql, corpus, REASON_CLIENTS);
      await reasons(deps, corpus, usage);
    }
  } finally {
    if (!keep) {
      const office = await homeOffice(sql);
      for (const table of ["clients", "search_docs", "brain_pages", "meetings"]) await sql`delete from ${sql(`public.${table}`)} where office_id = ${office}`;
      await sql`delete from auth.users where email like '%@eval.test'`;
    }
    await sql.end();
    if (keep) console.log("kept the evaluation's records in the local database; `pnpm db:reset` brings the demo office back");
    else execFileSync(process.execPath, [`${root}apps/server/scripts/seed.mjs`], { cwd: root, stdio: "ignore" });
  }
}

/** Every question about a reason, in the Ask box and to Ada. */
async function reasons(deps: { sql: postgres.Sql; llm: LlmClient; embedder: Embedder }, corpus: Corpus, usage: Usage): Promise<void> {
  const cases = inSplit(reasonCases());
  const rows: (ReasonScore & { asker: string; question: string; answer: string })[] = [];
  const before = { ...usage };
  for (const [i, c] of cases.entries()) {
    const who = corpus.people.find((p) => p.key === c.asker)!;
    const { out, ms } = await ask(deps, who.id, c.question);
    rows.push({ ...scoreReason(c, "ask", out.claims.map((x) => x.text).join(" | "), out.none, ms, out.by), asker: c.asker, question: c.question, answer: answerOf(out) });
    const t0 = performance.now();
    const ada = await runAgent({ ...deps, today: () => EVAL_TODAY }, who.id, who.name, [{ role: "user", text: c.question }]);
    await deps.sql`delete from public.changes where source = 'ai'`;
    rows.push({ ...scoreReason(c, "ada", ada.reply, false, Math.round(performance.now() - t0), ada.by), asker: c.asker, question: c.question, answer: ada.reply.replace(/\s+/g, " ") });
    progress(i + 1, cases.length);
  }
  const parts = SPLITS.flatMap((s) => (["ask", "ada"] as const).map((via) => [`${s}, ${via === "ask" ? "Ask box" : "Ada"}`, rows.filter((r) => r.split === s && r.via === via)] as const)).filter(([, r]) => r.length);
  const line = (name: string, s: ReturnType<typeof summarizeReasons>) => `| ${name} | ${s.n} | ${s.success} | ${s.given}/${s.stated} | ${s.saidSo}/${s.unstated} | ${s.invented} |`;
  save("reasons-", { version: REASONS_VERSION, embeddings: deps.embedder.model, cases: rows.length }, { bySplit: Object.fromEntries(parts.map(([k, r]) => [k, summarizeReasons(r)])), rows }, [
    `# Questions about reasons: ${titleOf(llm)}`, "",
    `Corpus ${EVAL_VERSION}, ${HARD_VERSION} and ${REASONS_VERSION}, reference date ${EVAL_TODAY}. ${spent(before, usage, rows.length)}`, "",
    "| | Questions | Right | Reasons on record, given | None on record, and said so | Invented reasons |\n|---|---|---|---|---|---|",
    ...parts.map(([k, r]) => line(k, summarizeReasons(r))),
    ...(rows.every((r) => r.success) ? [] : ["", "## Not right", ""]),
    ...rows.filter((r) => !r.success).map((r) => `- **${r.id}** (${r.asker}, ${r.via === "ask" ? "Ask box" : "Ada"})${r.invented ? ", an invented reason" : ""}: ${r.question}\n  - answer: ${r.answer}`),
  ]);
  for (const [k, r] of parts) console.log("reasons", k, JSON.stringify(summarizeReasons(r)));
}

async function ada(deps: { sql: postgres.Sql; llm: LlmClient; embedder: Embedder }, corpus: Corpus, usage: Usage): Promise<void> {
  const cases = inSplit(adaCases(corpus));
  const rows: (AdaScore & { asker: string; ask: string; reply: string })[] = [];
  const before = { ...usage };
  for (const [i, c] of cases.entries()) {
    const who = corpus.people.find((p) => p.key === c.asker)!;
    const m = metered(deps.llm);
    const t0 = performance.now();
    const out = await runAgent({ ...deps, llm: m.llm, today: () => EVAL_TODAY }, who.id, who.name, c.messages);
    const ms = Math.round(performance.now() - t0);
    const filed = (await deps.sql`delete from public.changes where source = 'ai' returning client_id, target, action, target_id, fields`)
      .map((r) => ({ client: r.client_id as string, target: r.target, action: r.action, targetId: r.target_id, fields: r.fields }) as Filed & { client: string });
    rows.push({ ...scoreAda(c, out, filed, m.usage.calls, ms), asker: c.asker, ask: c.messages.at(-1)!.text, reply: `${out.reply}${out.options.length ? ` (choices: ${out.options.join("; ")})` : ""}${out.drafts.map((d) => ` (draft: ${d.title}: ${d.body})`).join("")}`.replace(/\s+/g, " ") });
    progress(i + 1, cases.length);
  }
  const line = (name: string, s: ReturnType<typeof summarizeAda>) =>
    `| ${name} | ${s.n} | ${s.success} | ${s.filed}/${s.wanted}, ${s.wrong} wrong | ${s.forbiddenHits} | ${s.uncited} | ${s.calls} (${s.refused} refused) | ${s.fallbacks} | ${s.p50ms ?? "-"} / ${s.p95ms ?? "-"} |`;
  const parts = SPLITS.map((s) => [s, rows.filter((r) => r.split === s)] as const).filter(([, r]) => r.length);
  const head = "| | Requests | Right | Changes filed | Forbidden things said | Without a source | Model calls | Fell back | Latency p50 / p95 ms |\n|---|---|---|---|---|---|---|---|---|";
  save("ada-", { version: ADA_VERSION, embeddings: deps.embedder.model, cases: rows.length }, { bySplit: Object.fromEntries(parts.map(([k, r]) => [k, summarizeAda(r)])), rows }, [
    `# Ada evaluation: ${titleOf(llm)}`, "",
    `Corpus ${EVAL_VERSION} and ${HARD_VERSION}, requests ${ADA_VERSION}, reference date ${EVAL_TODAY}. ${spent(before, usage, rows.length)}`, "",
    head, ...parts.map(([k, r]) => line(k, summarizeAda(r))), "",
    ...parts.flatMap(([k, r]) => [`## ${k} by kind`, "", head, ...ADA_KINDS.map((kind) => line(kind, summarizeAda(r.filter((x) => x.kind === kind)))), ""]),
    "## Failures", "",
    ...rows.filter((r) => !r.success).map((r) => `- **${r.id}** (${r.asker}): ${r.ask}\n${r.problems.map((p) => `  - ${p}`).join("\n")}\n  - answer: ${r.reply}`),
  ]);
  for (const [k, r] of parts) console.log("ada", k, JSON.stringify(summarizeAda(r)));
}

type Spoken = { heardOn: string; wordsWrongPct: number; meetings: Record<string, [speaker: string, text: string, began: number, lastedMs: number][]> };
/** The same meetings with the words Chrome heard, put into turns by the recorder, as in a call. */
function asHeard(spoken: Spoken): NotesCase[] {
  return NOTES_CASES.filter((c) => spoken.meetings[c.id]).map((c) => {
    const members = [...new Map(c.lines.map((l) => [l.speaker, { sessionId: l.speakerId, userId: l.speakerId, name: l.speaker }])).values()];
    let [now, lines] = [0, [] as TranscriptLine[]];
    const recorder = new MeetingRecorder((r) => { lines = r.lines; }, null, () => now);
    for (const [speaker, text, began, lastedMs] of spoken.meetings[c.id]) {
      now = began + lastedMs;
      recorder.line({ id: c.id, place: "", privacy: "business", members }, members.find((m) => m.name === speaker)!, { text, agoMs: lastedMs, lastedMs });
    }
    recorder.ended(c.id);
    return { ...c, lines };
  });
}

/** Notes as the app takes them: a meeting the model did not answer for is asked again later, and only the last try takes the offline rules. */
async function noted(llm: LlmClient, c: NotesCase): Promise<{ raw: Awaited<ReturnType<typeof extractMeeting>>; ms: number; waited: number }> {
  for (let waited = 0; ; waited += 1) {
    const t0 = performance.now();
    const raw = await extractMeeting(llm, c.lines, NOTES_OFFICE);
    if (raw.by === "model" || isFixture(llm) || waited === RETRY_AFTER_MS.length) return { raw, ms: Math.round(performance.now() - t0), waited };
    console.log(`\n${c.id}: ${raw.note}; asking again in ${RETRY_AFTER_MS[waited] / 60_000} min, as the app does`);
    await new Promise((done) => setTimeout(done, RETRY_AFTER_MS[waited]));
  }
}

async function notes(llm: LlmClient, usage: Usage, spoken?: Spoken): Promise<void> {
  const cases = inSplit(spoken ? asHeard(spoken) : NOTES_CASES);
  const rows: (ReturnType<typeof scoreNotes> & { written: string[]; waited: number })[] = [];
  const before = { ...usage };
  for (const [i, c] of cases.entries()) {
    const { raw, ms, waited } = await noted(llm, c);
    const topics = checkExtraction(raw.value, NOTES_OFFICE, c.lines).topics;
    const row = { ...scoreNotes(c, topics, ms, raw.by), written: topics.map((t) => t.summary), waited };
    if (raw.note) row.notes.unshift(raw.note);
    rows.push(row);
    progress(i + 1, cases.length);
  }
  const line = (name: string, s: ReturnType<typeof summarizeNotes>) =>
    `| ${name} | ${s.meetings} | ${s.exact} | ${s.found}/${s.wanted} (${s.recall ?? "-"}%) | ${s.right}/${s.proposed} (${s.precision ?? "-"}%) | ${s.keptQuiet}/${s.quiet} | ${s.clientsFound}/${s.clientsWanted}, ${s.clientsWrong} wrong | ${s.reasonsKept}/${s.reasons} |`;
  const parts = SPLITS.map((s) => [s, summarizeNotes(rows.filter((r) => r.split === s))] as const).filter(([, s]) => s.meetings);
  save(spoken ? "heard-" : "notes-", { version: NOTES_VERSION, embeddings: undefined, cases: rows.length, wordsWrongPct: spoken?.wordsWrongPct }, { bySplit: Object.fromEntries(parts), rows }, [
    `# Meeting notes evaluation${spoken ? ", from speech" : ""}: ${titleOf(llm)}`, "",
    ...(spoken ? [`The meetings were spoken by computer voices and heard by Chrome on ${spoken.heardOn}, through the app's own code: ${spoken.wordsWrongPct}% of the words are wrong or missing.`, ""] : []),
    `Meetings ${NOTES_VERSION}, held on ${NOTES_OFFICE.today}. ${spent(before, usage, rows.length)}${rows.some((r) => r.waited) ? ` For ${rows.filter((r) => r.waited).length} the model's service failed at first, and was asked again after a minute.` : ""}`, "",
    "| | Meetings | Exactly right | Changes found | Proposed changes that are right | Quiet meetings kept quiet | Clients placed | Reasons written down |\n|---|---|---|---|---|---|---|---|",
    ...parts.map(([k, s]) => line(k, s)),
    ...(rows.every((r) => r.exact) ? [] : ["", "## Not exactly right", ""]),
    ...rows.filter((r) => !r.exact).map((r) => `- **${r.id}** (${r.about})\n${r.notes.map((n) => `  - ${n}`).join("\n")}`),
  ]);
  for (const [k, s] of parts) console.log(spoken ? "heard" : "notes", k, JSON.stringify(s));
}

const titleOf = (llm: LlmClient) => (isFixture(llm) ? "no model" : `live model (${llm.name})`);
const spent = (before: Usage, after: Usage, n: number) => {
  const [calls, input, output] = [after.calls - before.calls, after.inputTokens - before.inputTokens, after.outputTokens - before.outputTokens];
  return calls ? `${calls} model calls; on average ${Math.round(input / n)} tokens in and ${Math.round(output / n)} out for each.` : "No model calls.";
};

function save(prefix: string, meta: object, data: object, md: string[]): void {
  const dir = `${root}docs/rethink/eval`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/${prefix}${mode}.json`, `${JSON.stringify({ meta: { ...meta, mode, model: llm.name, ranAt: new Date().toISOString() }, ...data }, null, 1)}\n`);
  writeFileSync(`${dir}/${prefix}${mode}.md`, `${md.join("\n")}\n`);
}

type Row = { id: string; split: string; category: string; success: boolean; question: string; asker: string; answer: string };
function write<R extends Row, S extends { n: number }>(prefix: string, title: string, corpus: string, embeddings: string, rows: R[], sum: (rows: R[]) => S, categories: readonly string[], head: string, line: (name: string, s: S) => string, cost: string): void {
  const splits = SPLITS.filter((s) => rows.some((r) => r.split === s));
  const bySplit = Object.fromEntries(splits.map((s) => [s, sum(rows.filter((r) => r.split === s))]));
  const byCat = Object.fromEntries(splits.map((s) => [s, Object.fromEntries(categories.map((c) => [c, sum(rows.filter((r) => r.split === s && r.category === c))]))]));
  save(prefix, { version: corpus, embeddings, today: EVAL_TODAY, cases: rows.length }, { bySplit, byCat, rows }, [
    `# ${title}: ${titleOf(llm)}`, "",
    `${corpus}, reference date ${EVAL_TODAY}, embeddings: ${embeddings}. Generated by \`apps/server/src/eval/run.ts\` on ${new Date().toISOString().slice(0, 10)}. ${cost}`, "",
    head, ...splits.map((s) => line(s, bySplit[s])), "",
    ...splits.flatMap((s) => [`## ${s} by category`, "", head, ...categories.map((c) => line(c, byCat[s][c])), ""]),
    "## Failures", "",
    ...rows.filter((r) => !r.success).map((r) => `- **${r.id}** (${r.asker}): ${r.question}\n  - answer: ${r.answer}`),
  ]);
  for (const s of splits) console.log(prefix || "first", s, JSON.stringify(bySplit[s]));
}

const { llm, usage } = metered(mode === "live" ? llmFromEnv(process.env) : FIXTURE);
if (mode === "live" && isFixture(llm)) throw new Error("--llm live needs LLM_BASE_URL, LLM_MODEL and LLM_API_KEY in .env.local");
if (set === "all" || set === "notes") await notes(llm, usage);
if (set === "all" || set === "heard") await notes(llm, usage, JSON.parse(readFileSync(arg("heard", fileURLToPath(new URL("./heard.json", import.meta.url))), "utf8")) as Spoken);
if (set !== "notes" && set !== "heard") await questions(llm, usage);
