import { z } from "zod";
import { ALLOWED_FIELDS, ChangeAction, ChangeTarget, changeKind, type ChangeKind } from "../records/index.js";
import { isDay } from "../time/index.js";

/**
 * Business meetings (M5). Each person captions their own speech in a business call; the room
 * keeps the lines; when the call ends the server asks the extractor (an LLM, or the offline
 * fixture) for a summary, topics and proposals, then checks every one of them against the
 * records it was shown before anything is stored.
 */

export const LINE_MAX = 500;
export const MEETING_MAX_LINES = 2000;

/**
 * A caption line sent by its speaker, only while their call is business. Speech becomes text
 * seconds after it was said, so a line says how long ago it began and how long it took.
 */
export const TranscriptLineSend = z.object({
  callId: z.string().min(1).max(80),
  text: z.string().trim().min(1).max(LINE_MAX),
  agoMs: z.number().int().min(0).max(120_000).default(0),
  lastedMs: z.number().int().min(0).max(120_000).default(0),
}).strict();
export type TranscriptLineSend = z.infer<typeof TranscriptLineSend>;
export type TranscriptLineOut = z.input<typeof TranscriptLineSend>;

export type TranscriptLine = { speakerId: string; speaker: string; text: string; at: number };

/** What the extractor is shown: the clients it may place topics on, with their records. */
export type MeetingContext = {
  /** YYYY-MM-DD of the meeting, for dates like "5 Feb". */
  today: string;
  /** The client whose room it was held in, if it was. */
  roomOf?: string | null;
  /** Who can own a task or a promise: the team, without guests. */
  people: { id: string; name: string }[];
  clients: {
    id: string;
    name: string;
    projects: { id: string; name: string; milestones: { id: string; name: string; dueDate: string | null }[]; tasks: { id: string; title: string; status: string }[] }[];
    promises: { id: string; text: string; status: string }[];
  }[];
};

const Fields = z.record(z.string(), z.union([z.string(), z.null()]));

export const ProposalOut = z.object({
  target: ChangeTarget,
  action: ChangeAction,
  targetId: z.string().nullable(),
  fields: Fields,
  summary: z.string().trim().min(1).max(300),
  /** The transcript line where the team agreed on it: its evidence. Without one it is dropped. */
  line: z.number().int().nonnegative().nullable().default(null),
}).strict();
export type ProposalOut = z.infer<typeof ProposalOut>;

/** The extractor's answer, validated with Zod (AGENTS.md: every LLM output is). */
export const MeetingExtraction = z.object({
  summary: z.string().trim().min(1).max(2000),
  topics: z.array(z.object({
    title: z.string().trim().min(1).max(160),
    clientId: z.string().nullable(),
    summary: z.string().trim().min(1).max(2000),
    /** Transcript line numbers (0-based) the topic came from: its sources. */
    lines: z.array(z.number().int().nonnegative()).max(500),
    proposals: z.array(ProposalOut).max(20),
  }).strict()).max(20),
}).strict();
export type MeetingExtraction = z.infer<typeof MeetingExtraction>;

export type CheckedProposal = ProposalOut & {
  kind: ChangeKind;
  /** The words it came from, a line for each speaker: "Theo Grant: Then let's move Go-live to 5 Feb." */
  quote: string;
};
export type CheckedTopic = Omit<MeetingExtraction["topics"][number], "proposals"> & { projectId: string | null; proposals: CheckedProposal[] };

/** What a change keeps of the words it came from (public.changes.quote). */
const QUOTE_MAX = 400;

const STATUS: Partial<Record<ChangeTarget, readonly string[]>> = {
  task: ["todo", "in_progress", "blocked", "done"],
  milestone: ["upcoming", "done", "missed"],
  promise: ["open", "kept", "broken"],
};

/**
 * Keep only what the records and the transcript support: a topic's client must be one it was
 * shown (else the topic goes unplaced), line numbers must exist, and each proposal must point at
 * the line that agreed on it, name a record of that client, set only allowed fields with values
 * that exist (a real day, a known status, somebody on the team), and belong to that client when
 * it is new. An unplaced topic keeps its proposals for whoever places it.
 */
export function checkExtraction(raw: MeetingExtraction, context: MeetingContext, transcript: readonly TranscriptLine[]): { summary: string; topics: CheckedTopic[] } {
  const lineCount = transcript.length;
  const topics = raw.topics.map((topic): CheckedTopic => {
    const client = context.clients.find((c) => c.id === topic.clientId) ?? null;
    const lines = [...new Set(topic.lines.filter((n) => n < lineCount))].sort((a, b) => a - b);
    const proposals: CheckedProposal[] = [];
    for (const p of topic.proposals) {
      const checked = checkProposal(p, client, context, transcript);
      if (checked) proposals.push(checked);
    }
    const projectIds = new Set(proposals.map((p) => projectOf(p, client)).filter((x): x is string => Boolean(x)));
    return { title: topic.title, clientId: client?.id ?? null, summary: topic.summary, lines, proposals, projectId: projectIds.size === 1 ? [...projectIds][0] : null };
  });
  return { summary: raw.summary, topics: topics.filter((t) => t.lines.length > 0 || t.proposals.length > 0) };
}

function projectOf(p: ProposalOut, client: MeetingContext["clients"][number] | null): string | null {
  if (!client) return null;
  if (p.fields.project_id) return p.fields.project_id;
  for (const project of client.projects) {
    if (project.milestones.some((m) => m.id === p.targetId) || project.tasks.some((t) => t.id === p.targetId)) return project.id;
  }
  return null;
}

/** The records a proposal may point at, by kind. */
function knows(client: MeetingContext["clients"][number], target: ChangeTarget, id: string): boolean {
  if (target === "promise") return client.promises.some((x) => x.id === id);
  if (target === "milestone") return client.projects.some((x) => x.milestones.some((m) => m.id === id));
  return client.projects.some((x) => x.tasks.some((t) => t.id === id));
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Whether these words name the day: "11 February", "Feb 11th", "the 11th". */
function saysDay(words: string, day: string): boolean {
  const [month, date] = [MONTHS[Number(day.slice(5, 7)) - 1], Number(day.slice(8))];
  const nth = `${date}(?:st|nd|rd|th)`;
  return new RegExp(`\\b(?:${nth}|${date})\\s+(?:of\\s+)?${month}|\\b${month}[a-z]*\\s+(?:the\\s+)?(?:${nth}|${date})\\b|\\bthe\\s+${nth}\\b`, "i").test(words);
}

/**
 * The words behind a change, for the person who decides on it. "Agreed" alone shows them nothing:
 * the line that named the new day comes before it, and a question is followed by its answer.
 */
function wordsBehind(at: number, day: string | null | undefined, transcript: readonly TranscriptLine[]): string {
  const words = (l: TranscriptLine) => `${l.speaker}: ${l.text}`;
  const lines = [words(transcript[at])];
  if (isDay(day) && !saysDay(transcript[at].text, day)) {
    const named = transcript.slice(Math.max(0, at - 5), at).reverse().find((l) => saysDay(l.text, day));
    if (named) lines.unshift(words(named));
  }
  if (transcript[at].text.trim().endsWith("?") && transcript[at + 1]) lines.push(words(transcript[at + 1]));
  while (lines.length > 1 && lines.join("\n").length > QUOTE_MAX) lines.pop();
  return lines.join("\n").slice(0, QUOTE_MAX);
}

function checkProposal(p: ProposalOut, client: MeetingContext["clients"][number] | null, context: MeetingContext, transcript: readonly TranscriptLine[]): CheckedProposal | null {
  if (p.action === "delete" || p.target === "client" || p.target === "project") return null; // meetings never delete or rename
  if (p.line === null || !transcript[p.line]) return null; // nobody said it
  const quote = wordsBehind(p.line, p.fields.due_date, transcript);
  const fields = { ...p.fields };
  for (const key of Object.keys(fields)) if (!ALLOWED_FIELDS[p.target].includes(key)) delete fields[key];
  if (fields.owner_id && !context.people.some((x) => x.id === fields.owner_id)) delete fields.owner_id;
  if ("due_date" in fields && fields.due_date !== null && !isDay(fields.due_date)) return null;
  if ("status" in fields && !(STATUS[p.target] ?? []).includes(String(fields.status))) return null;
  if (Object.keys(fields).length === 0) return null;
  if (p.action === "create") {
    if (p.target === "promise") {
      if (!fields.text) return null;
      if (client) fields.client_id = client.id; else delete fields.client_id;
    } else {
      if (!(p.target === "task" ? fields.title : fields.name)) return null;
      const project = client?.projects.find((x) => x.id === fields.project_id) ?? client?.projects[0];
      if (client && !project) return null;
      if (project) fields.project_id = project.id; else delete fields.project_id;
    }
    return { ...p, targetId: null, fields, quote, kind: changeKind(p.target, "create", fields) };
  }
  const targetId = p.targetId;
  if (!targetId || !(client ? [client] : context.clients).some((c) => knows(c, p.target, targetId))) return null;
  delete fields.project_id;
  delete fields.client_id;
  if (Object.keys(fields).length === 0) return null;
  return { ...p, fields, quote, kind: changeKind(p.target, "update", fields) };
}
