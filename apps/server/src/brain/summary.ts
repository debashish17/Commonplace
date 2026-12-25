import { createHash } from "node:crypto";
import type postgres from "postgres";
import { AskModelAnswer, type BrainSummary } from "@office/shared";
import { asPerson } from "../access/asPerson.js";
import { isFixture, structured, type LlmClient } from "../llm/llm.js";

/**
 * "Where things stand" on a client or project page: the one part of the brain a model writes.
 * It is written when somebody opens the page and its facts have changed, from the page's own
 * lines, and every sentence cites the lines it rests on; a sentence without one is dropped. One
 * summary is kept per page and everyone who may open the page reads the same one, so it is
 * written only from lines all of them may see: nothing about a private project reaches it.
 */
export const SUMMARY_PROMPT = `You write "Where things stand" for one page of a client-services team's records.
From the numbered lines, write two to four short sentences that a teammate who was away would want first:
how the client or project is doing, what is next and when, what is blocked or late (compare dates with "today"), and what was promised.
Use only the lines, and call one thing the reason for another only when a line does. Every sentence cites the numbers of the lines that state it. Do not repeat a line word for word, and leave out what nobody needs.
If the lines say almost nothing yet, answer {"none": true, "claims": []}.
Return one JSON object: {"none": boolean, "claims": [{"text": string, "sources": number[]}]}.`;

type Line = { id: string; text: string };
const LINES_MAX = 80;
/** What every page starts with; a page with nothing else has nothing to sum up. */
const HEADER = /^(Status: |Projects: |Lead: |A project for |\d+ \w+ \d+: New project: )/;

export type SummaryPage = { id: string; kind: "client" | "project"; title: string; client_id: string; project_id: string | null };

/** The page, when it is one that has a summary and this person may open it. */
export async function summaryPage(sql: postgres.Sql, personId: string, pageId: string): Promise<SummaryPage | null> {
  const [page] = await asPerson(sql, personId, (tx) => tx<SummaryPage[]>`select id, kind, title, client_id, project_id from public.brain_pages where id = ${pageId} and kind in ('client', 'project')`);
  return page ?? null;
}

/** That page's summary: the one kept while its facts are the same, else written now. */
export async function writeSummary(deps: { sql: postgres.Sql; llm: LlmClient }, page: SummaryPage, today: string): Promise<BrainSummary> {
  const pageId = page.id;
  const lines = await sharedLines(deps.sql, page);
  if (lines.every((l) => HEADER.test(l.text))) return { claims: [], by: "fixture", at: new Date().toISOString() };
  // Written again when a line changes, when the model does, and each day ("late" depends on it).
  const inputs = createHash("sha1").update(JSON.stringify([deps.llm.name, today, lines.map((l) => l.text)])).digest("hex");
  const [kept] = await deps.sql`select claims, model, inputs, at from public.brain_summaries where page_id = ${pageId}`;
  if (kept?.inputs === inputs) return { claims: kept.claims, by: kept.model === "fixture" ? "fixture" : "model", at: (kept.at as Date).toISOString() };

  const user = JSON.stringify({ today, page: page.title, lines: lines.map((l, i) => `${i + 1}. ${l.text}`) });
  const out = await structured(deps.llm, { system: SUMMARY_PROMPT, user, schema: AskModelAnswer, fixture: () => offlineSummary(lines) });
  const claims = out.value.none ? [] : out.value.claims
    .filter((c) => c.sources.every((n) => n <= lines.length))
    .slice(0, 4)
    .map((c) => ({ text: c.text, sources: [...new Set(c.sources)].map((n) => lines[n - 1]) }));
  const at = new Date();
  // The model was away: show the offline version now, and try again at the next visit.
  if (out.by === "model" || isFixture(deps.llm)) {
    await deps.sql`
      insert into public.brain_summaries (page_id, claims, model, inputs, at) values (${pageId}, ${deps.sql.json(claims)}, ${out.by === "model" ? deps.llm.name : "fixture"}, ${inputs}, ${at})
      on conflict (page_id) do update set claims = excluded.claims, model = excluded.model, inputs = excluded.inputs, at = excluded.at`;
  }
  return { claims, by: out.by, at: at.toISOString() };
}

/** The page's lines, and for a client those of its projects, that every reader of the page may see. */
async function sharedLines(sql: postgres.Sql, page: SummaryPage): Promise<Line[]> {
  const rows = await sql`
    select l.id, l.text, p.kind, l.source_kind
    from public.brain_lines l join public.brain_pages p on p.id = l.page_id left join public.projects pr on pr.id = coalesce(l.project_id, p.project_id)
    where not l.hidden
      and (p.id = ${page.id} or (${page.kind === "client"} and p.kind = 'project' and p.client_id = ${page.client_id}))
      and (pr.id is null or not pr.is_private or pr.id = ${page.project_id})
    order by (p.id = ${page.id}) desc, p.title, l.position`;
  // The facts first, then the latest of what happened.
  const facts = rows.filter((r) => r.source_kind !== "timeline");
  const events = rows.filter((r) => r.source_kind === "timeline").slice(-15);
  return [...facts, ...events].slice(0, LINES_MAX).map((r) => ({ id: r.id as string, text: String(r.text).replace(/\[\[([^[\]]+)\]\]/g, "$1") }));
}

/** Without a model: the next milestone, what is blocked and what is promised, as the lines say it. */
function offlineSummary(lines: Line[]): { none: boolean; claims: { text: string; sources: number[] }[]; which: number[] } {
  const find = (pattern: RegExp, max: number) => lines.map((l, i) => ({ text: l.text, n: i + 1 })).filter((l) => pattern.test(l.text)).slice(0, max);
  const claims = [
    ...find(/^Status: /, 1),
    ...find(/^Milestone .*: .*upcoming\.$/, 1),
    ...find(/^Task .*: blocked/, 1),
    ...find(/^Promised: .*\(open/, 1),
  ].map((l) => ({ text: l.text, sources: [l.n] }));
  return { none: claims.length === 0, claims, which: [] };
}
