import { MeetingExtraction, isDay, type MeetingContext, type ProposalOut, type TranscriptLine } from "@office/shared";
import { structured, type LlmClient } from "../llm/llm.js";

/**
 * Meeting -> summary, topics (one per client it touched) and proposals (M5). The model sees the
 * numbered transcript and the records of the clients it may place topics on; whatever it says is
 * validated and then checked against those records (checkExtraction) before anything is stored.
 */
export const MEETING_PROMPT = `You take notes for a client-services team. Write them from the meeting transcript, as one JSON object:
{"summary":"...","topics":[{"title":"a few words","clientId":id or null,"summary":"...","lines":[numbers],"proposals":[
  {"target":"milestone"|"task"|"promise","action":"update"|"create","targetId":id or null,"fields":{...},"summary":"short imperative line","line":number}]}]}
- "summary": two or three plain sentences about the whole meeting.
- Both summaries say what was agreed, not what was done: a change the meeting agreed only waits for a
  person to approve it. Write "agreed to move training to 27 January", never "training was moved".
- "topics": one per client the meeting discussed. "clientId" is that client's id from the records, or null
  when no client is clearly meant. "lines" lists the transcript line numbers the topic comes from. Its
  "summary" says what was said about it, with the reason when somebody gave one for a change, using only
  the transcript; it writes names, never "he" or "she". Small talk is no topic: with nothing to note,
  "topics" is [].
- "proposals", inside their topic: record changes the team clearly agreed on, using only ids from the
  records. "line" is the number of the transcript line that agreed on it.
  Fields: milestone {name, due_date YYYY-MM-DD, status upcoming|done|missed, project_id}; task {title,
  status todo|in_progress|blocked|done, owner_id, due_date, note, project_id}; promise {text, owner_id,
  due_date, status open|kept|broken}. New tasks need "title", new milestones "name", new promises "text".
  - A task is work someone took on or was given. A promise is something the team told the client it will do.
  - "owner_id" is the id, from "people", of whoever took it on ("I'll do it" means the speaker). Leave it out when nobody did.
  - Only what was settled: leave out ideas, questions, worries, conditions and anything the meeting took back.
    When a later line changes an earlier decision, propose only the final one.
  - A task or promise is new ("create") unless they name one from the records; being about the same subject is not enough.
  - "fields" holds only values that change. Leave out a change the records already show.
  - Take days like "next Friday" from "calendar".
The transcript was written down by a speech recogniser, and it mishears. Sentences come in pieces and
without punctuation, small words go missing, and names, numbers and work words come out as others that
sound alike: "girl live" was go-live, "copper leaf" the client Copperleaf, "the night of April" the 9th.
Read each line by its sound, next to the lines around it and the names in the records, and take what was
most likely said. Write names as the records spell them. "room", when given, is the client whose room
they met in, and the one they mean unless they name another.
Never invent people, dates, records or ids. What you cannot make out even so, leave out. Answer with JSON only.`;

/** Today and the days after it with their weekdays, so nobody has to count. */
function twoWeeks(today: string): string {
  const day = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000);
  return Array.from({ length: 15 }, (_, n) => `${day(n).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" })} ${day(n).toISOString().slice(0, 10)}`).join(", ");
}

/** A long meeting takes the model longer than a question does. */
const MEETING_TIMEOUT_MS = 120_000;

export async function extractMeeting(llm: LlmClient, lines: TranscriptLine[], context: MeetingContext) {
  const { shown, real } = withShortIds(context);
  const user = JSON.stringify({
    today: context.today,
    calendar: twoWeeks(context.today),
    people: shown.people,
    ...(shown.roomOf ? { room: shown.roomOf } : {}),
    records: shown.clients,
    transcript: lines.map((l, i) => `${i}. ${l.speaker}: ${l.text}`),
  });
  const out = await structured(llm, { system: MEETING_PROMPT, user, schema: MeetingExtraction, fixture: () => fixtureExtract(lines, context), timeoutMs: MEETING_TIMEOUT_MS });
  return out.by === "model" ? { ...out, value: withRealIds(out.value, real) } : out;
}

/**
 * The model works with short ids ("t3") instead of the records' own: they cost far fewer tokens,
 * and one it makes up or mistypes names nothing, so the check drops it.
 */
function withShortIds(context: MeetingContext): { shown: MeetingContext; real: Map<string, string> } {
  const real = new Map<string, string>();
  const counts = new Map<string, number>();
  const short = (letter: string, id: string): string => {
    const n = (counts.get(letter) ?? 0) + 1;
    counts.set(letter, n);
    real.set(`${letter}${n}`, id);
    return `${letter}${n}`;
  };
  const shown: MeetingContext = {
    today: context.today,
    roomOf: null,
    people: context.people.map((p) => ({ ...p, id: short("u", p.id) })),
    clients: context.clients.map((c) => ({
      ...c,
      id: short("c", c.id),
      projects: c.projects.map((p) => ({
        ...p,
        id: short("p", p.id),
        milestones: p.milestones.map((m) => ({ ...m, id: short("m", m.id) })),
        tasks: p.tasks.map((t) => ({ ...t, id: short("t", t.id) })),
      })),
      promises: c.promises.map((p) => ({ ...p, id: short("r", p.id) })),
    })),
  };
  shown.roomOf = shown.clients.find((c) => real.get(c.id) === context.roomOf)?.id ?? null;
  return { shown, real };
}

function withRealIds(out: MeetingExtraction, real: Map<string, string>): MeetingExtraction {
  const id = (short: string | null | undefined) => (short ? real.get(short) ?? null : null);
  return {
    ...out,
    topics: out.topics.map((t) => ({
      ...t,
      clientId: id(t.clientId),
      proposals: t.proposals.map((p) => {
        const fields = { ...p.fields };
        for (const key of ["owner_id", "project_id", "client_id"]) {
          if (!(key in fields)) continue;
          const found = id(fields[key]);
          if (found) fields[key] = found;
          else delete fields[key];
        }
        return { ...p, targetId: id(p.targetId), fields };
      }),
    })),
  };
}

// ---------------------------------------------------------------- the offline extractor

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const STOP = new Set(["the", "and", "for", "with", "our", "their", "this", "that", "from", "into", "page", "pages"]);
const words = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g)?.filter((w) => w.length > 2 && !STOP.has(w)) ?? [];

/** "5 Feb", "February 5", "2027-02-05" -> YYYY-MM-DD, on or after today. */
export function parseDate(text: string, today: string): string | null {
  const iso = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) return isDay(iso[0]) ? iso[0] : null;
  const t = text.toLowerCase();
  const a = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]{3})[a-z]*\b/);
  const b = t.match(/\b([a-z]{3})[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?\b/);
  let day: number | null = null;
  let month = -1;
  if (a && MONTHS.includes(a[2])) [day, month] = [Number(a[1]), MONTHS.indexOf(a[2])];
  else if (b && MONTHS.includes(b[1])) [day, month] = [Number(b[2]), MONTHS.indexOf(b[1])];
  if (day === null || month < 0 || day < 1 || day > 31) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  const inYear = (year: number) => `${year}-${pad(month + 1)}-${pad(day)}`;
  const year = Number(today.slice(0, 4));
  const found = inYear(year) < today ? inYear(year + 1) : inYear(year);
  return isDay(found) ? found : null;
}

/** The item a phrase names, by its words; null when none does, or when two fit equally well. */
function best<T>(phrase: string, items: T[], name: (t: T) => string): T | null {
  const want = new Set(words(phrase));
  let top: T | null = null;
  let score = 0;
  for (const item of items) {
    const have = words(name(item));
    if (!have.length) continue;
    const hit = have.filter((w) => want.has(w)).length;
    const s = hit / have.length;
    if (hit === 0 || s < 0.5) continue;
    if (s > score) [top, score] = [item, s];
    else if (s === score) top = null;
  }
  return top;
}

const YES = /^\W*(?:yes|yeah|yep|sure|ok|okay|agreed|fine|sounds good|good idea|let's do|please do|go ahead|of course)\b/i;
/** A question decides nothing. What it suggests counts when whoever speaks next says yes. */
const decided = (lines: TranscriptLine[], i: number): boolean =>
  !lines[i].text.trim().endsWith("?") || (lines[i + 1]?.speakerId !== lines[i].speakerId && YES.test(lines[i + 1]?.text ?? ""));

/** A line opening like this leaves the current client's topic. */
const TOPIC_BREAK = /^\s*(?:separately|unrelated(?:ly)?|internally|on another note|one more (?:thing|item))\b/;

const STATUS_WORDS: [RegExp, string][] = [
  [/\b(done|finished|complete|completed|shipped)\b/, "done"],
  [/\bblocked\b/, "blocked"],
  [/\b(in progress|started|underway)\b/, "in_progress"],
];

function proposalsFor(text: string, client: MeetingContext["clients"][number] | null, today: string, line: number): ProposalOut[] {
  const out: ProposalOut[] = [];
  // A project named in the line is the one meant.
  const named = client?.projects.filter((p) => text.toLowerCase().includes(p.name.toLowerCase())) ?? [];
  const projects = named.length ? named : client?.projects ?? [];
  const milestones = projects.flatMap((p) => p.milestones);
  const tasks = projects.flatMap((p) => p.tasks);
  const sentence = text.replace(/[.!?]+$/, "");

  const move = sentence.match(/\b(?:move|moving|push|pushing|shift|set|slip)\s+(?:the\s+)?(.+?)\s+(?:to|back to|out to)\s+(.+)$/i);
  if (move) {
    const date = parseDate(move[2], today);
    const m = best(move[1], milestones, (x) => x.name);
    const t = m ? null : best(move[1], tasks, (x) => x.title);
    if (date && m) out.push({ target: "milestone", action: "update", targetId: m.id, fields: { due_date: date }, summary: `Move ${m.name} to ${date}`, line });
    else if (date && t) out.push({ target: "task", action: "update", targetId: t.id, fields: { due_date: date }, summary: `${t.title}: due ${date}`, line });
    if (date && (m || t)) return out;
  }

  const promise = sentence.match(/\b(?:we(?:'ll| will)? promised?|we commit(?:ted)? to)\s+(?:(?:them|the client|to)\s+)*(.+)$/i);
  if (promise) {
    const said = promise[1].trim();
    const body = client && said.toLowerCase().startsWith(`${client.name.toLowerCase()} `) ? said.slice(client.name.length).trim() : said;
    const due = parseDate(body, today);
    out.push({ target: "promise", action: "create", targetId: null, fields: { text: body[0].toUpperCase() + body.slice(1), ...(due ? { due_date: due } : {}) }, summary: `Promise: ${body}`, line });
    return out;
  }

  const task = sentence.match(/\b(?:new task|add a task|action item|to-?do)\b(?:[^:]{0,80}:)?\s*-?\s*(?:to\s+)?(.+)$/i);
  if (task) {
    const title = task[1].trim();
    out.push({ target: "task", action: "create", targetId: null, fields: { title: title[0].toUpperCase() + title.slice(1), ...(named.length === 1 ? { project_id: named[0].id } : {}) }, summary: `New task: ${title}`, line });
    return out;
  }

  for (const [pattern, status] of STATUS_WORDS) {
    if (!pattern.test(sentence.toLowerCase())) continue;
    const t = best(sentence, tasks, (x) => x.title);
    if (t && t.status !== status) out.push({ target: "task", action: "update", targetId: t.id, fields: { status }, summary: `${t.title}: ${status.replace("_", " ")}`, line });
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
    for (const p of decided(lines, i) ? proposalsFor(line.text, client, context.today, i) : []) {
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
