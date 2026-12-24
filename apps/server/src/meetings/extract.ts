import { MeetingExtraction, type MeetingContext, type ProposalOut, type TranscriptLine } from "@office/shared";
import { structured, type LlmClient } from "../llm/llm.js";

/**
 * Meeting -> summary, topics (one per client it touched) and proposals (M5). The model sees the
 * numbered transcript and the records of the clients it may place topics on; whatever it says is
 * validated and then checked against those records (checkExtraction) before anything is stored.
 */
const SYSTEM = `You take notes for a client-services team. From a meeting transcript, write:
- "summary": two or three plain sentences about the whole meeting.
- "topics": one per client the meeting discussed. "clientId" is that client's id from the records,
  or null when no client is clearly meant. "lines" lists the transcript line numbers the topic
  comes from. "summary" says what was said about it, using only the transcript.
- "proposals" per topic: record changes the team clearly agreed on, using only ids from the records:
  {"target":"milestone"|"task"|"promise","action":"update"|"create","targetId":id or null,
   "fields":{...},"summary":"short imperative line"}.
  Fields: milestone {due_date YYYY-MM-DD, status upcoming|done|missed}; task {status
  todo|in_progress|blocked|done, due_date, note, title, project_id}; promise {text, due_date,
  status open|kept|broken}. New tasks need "title"; new promises need "text".
Never invent people, dates, records or ids. Leave anything uncertain out. Answer with JSON only.`;

export async function extractMeeting(llm: LlmClient, lines: TranscriptLine[], context: MeetingContext) {
  const user = JSON.stringify({
    today: context.today,
    records: context.clients,
    transcript: lines.map((l, i) => `${i}. ${l.speaker}: ${l.text}`),
  });
  return structured(llm, { system: SYSTEM, user, schema: MeetingExtraction, fixture: () => fixtureExtract(lines, context) });
}

// ---------------------------------------------------------------- the offline extractor

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const STOP = new Set(["the", "and", "for", "with", "our", "their", "this", "that", "from", "into", "page", "pages"]);
const words = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g)?.filter((w) => w.length > 2 && !STOP.has(w)) ?? [];

/** "5 Feb", "February 5", "2027-02-05" -> YYYY-MM-DD, on or after today. */
export function parseDate(text: string, today: string): string | null {
  const iso = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const t = text.toLowerCase();
  const a = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]{3})[a-z]*\b/);
  const b = t.match(/\b([a-z]{3})[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?\b/);
  let day: number | null = null;
  let month = -1;
  if (a && MONTHS.includes(a[2])) [day, month] = [Number(a[1]), MONTHS.indexOf(a[2])];
  else if (b && MONTHS.includes(b[1])) [day, month] = [Number(b[2]), MONTHS.indexOf(b[1])];
  if (day === null || month < 0 || day < 1 || day > 31) return null;
  let year = Number(today.slice(0, 4));
  const pad = (n: number) => String(n).padStart(2, "0");
  if (`${year}-${pad(month + 1)}-${pad(day)}` < today) year += 1;
  return `${year}-${pad(month + 1)}-${pad(day)}`;
}

function best<T>(phrase: string, items: T[], name: (t: T) => string): T | null {
  const want = new Set(words(phrase));
  let top: T | null = null;
  let score = 0;
  for (const item of items) {
    const have = words(name(item));
    if (!have.length) continue;
    const hit = have.filter((w) => want.has(w)).length;
    const s = hit / have.length;
    if (hit > 0 && s >= 0.5 && s > score) [top, score] = [item, s];
  }
  return top;
}

/** A line opening like this leaves the current client's topic. */
const TOPIC_BREAK = /^\s*(?:separately|unrelated(?:ly)?|internally|on another note|one more (?:thing|item))\b/;

const STATUS_WORDS: [RegExp, string][] = [
  [/\b(done|finished|complete|completed|shipped)\b/, "done"],
  [/\bblocked\b/, "blocked"],
  [/\b(in progress|started|underway)\b/, "in_progress"],
];

function proposalsFor(text: string, client: MeetingContext["clients"][number] | null, today: string): ProposalOut[] {
  const out: ProposalOut[] = [];
  const milestones = client?.projects.flatMap((p) => p.milestones) ?? [];
  const tasks = client?.projects.flatMap((p) => p.tasks) ?? [];
  const sentence = text.replace(/[.!?]+$/, "");

  const move = sentence.match(/\b(?:move|moving|push|pushing|shift|set|slip)\s+(?:the\s+)?(.+?)\s+(?:to|back to|out to)\s+(.+)$/i);
  if (move) {
    const date = parseDate(move[2], today);
    const m = best(move[1], milestones, (x) => x.name);
    const t = m ? null : best(move[1], tasks, (x) => x.title);
    if (date && m) out.push({ target: "milestone", action: "update", targetId: m.id, fields: { due_date: date }, summary: `Move ${m.name} to ${date}` });
    else if (date && t) out.push({ target: "task", action: "update", targetId: t.id, fields: { due_date: date }, summary: `${t.title}: due ${date}` });
    if (date && (m || t)) return out;
  }

  const promise = sentence.match(/\b(?:we(?:'ll| will)? promised?|we commit(?:ted)? to)\s+(?:(?:them|the client|to)\s+)*(.+)$/i);
  if (promise) {
    const body = promise[1].trim();
    const due = parseDate(body, today);
    out.push({ target: "promise", action: "create", targetId: null, fields: { text: body[0].toUpperCase() + body.slice(1), ...(due ? { due_date: due } : {}) }, summary: `Promise: ${body}` });
    return out;
  }

  const task = sentence.match(/\b(?:new task|add a task|action item|to-?do)\s*[:-]?\s*(?:to\s+)?(.+)$/i);
  if (task) {
    const title = task[1].trim();
    out.push({ target: "task", action: "create", targetId: null, fields: { title: title[0].toUpperCase() + title.slice(1) }, summary: `New task: ${title}` });
    return out;
  }

  for (const [pattern, status] of STATUS_WORDS) {
    if (!pattern.test(sentence.toLowerCase())) continue;
    const t = best(sentence, tasks, (x) => x.title);
    if (t && t.status !== status) out.push({ target: "task", action: "update", targetId: t.id, fields: { status }, summary: `${t.title}: ${status.replace("_", " ")}` });
    break;
  }
  return out;
}

/**
 * Deterministic notes: a line that names a client (its name or first word) opens that client's
 * topic; following lines stay with it until another client is named, or a line opens with
 * "separately", "unrelated" or "internally". Lines outside any client are "General"; that topic is kept only when it proposes something (it goes to the drawer).
 */
export function fixtureExtract(lines: TranscriptLine[], context: MeetingContext): MeetingExtraction {
  const aliases = context.clients.map((c) => ({
    client: c,
    names: [c.name.toLowerCase(), c.name.split(/\s+/)[0].toLowerCase(), ...c.projects.map((p) => p.name.toLowerCase())].filter((n) => n.length >= 3),
  }));
  const topics = new Map<string, { clientId: string | null; title: string; lines: number[]; said: string[]; proposals: ProposalOut[] }>();
  let current: string = "general";
  lines.forEach((line, i) => {
    const text = line.text.toLowerCase();
    const named = aliases.find((a) => a.names.some((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(text)));
    if (named) current = named.client.id;
    else if (TOPIC_BREAK.test(text)) current = "general";
    const client = context.clients.find((c) => c.id === current) ?? null;
    let topic = topics.get(current);
    if (!topic) {
      topic = { clientId: client?.id ?? null, title: client ? client.name : "General", lines: [], said: [], proposals: [] };
      topics.set(current, topic);
    }
    topic.lines.push(i);
    topic.said.push(`${line.speaker}: ${line.text}`);
    for (const p of proposalsFor(line.text, client, context.today)) {
      if (!topic.proposals.some((q) => q.summary === p.summary)) topic.proposals.push(p);
    }
  });
  const kept = [...topics.values()].filter((t) => t.clientId !== null || t.proposals.length > 0);
  const speakers = [...new Set(lines.map((l) => l.speaker))];
  const placed = kept.filter((t) => t.clientId).map((t) => t.title);
  const summary = `${speakers.join(", ")} met (${lines.length} lines).${placed.length ? ` They talked about ${placed.join(" and ")}.` : ""}${kept.some((t) => !t.clientId) ? " Some of it is not about a known client." : ""}`;
  return {
    summary,
    topics: kept.map((t) => ({
      title: t.clientId ? t.title : t.proposals[0]?.summary ?? "General",
      clientId: t.clientId,
      summary: t.said.slice(0, 4).join(" · ").slice(0, 600),
      lines: t.lines,
      proposals: t.proposals,
    })),
  };
}
