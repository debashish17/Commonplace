import { z } from "zod";
import { ALLOWED_FIELDS, ChangeAction, ChangeTarget, changeKind, type ChangeKind } from "../records/index.js";

/**
 * Business meetings (M5). Each person captions their own speech in a business call; the room
 * keeps the lines; when the call ends the server asks the extractor (an LLM, or the offline
 * fixture) for a summary, topics and proposals, then checks every one of them against the
 * records it was shown before anything is stored.
 */

export const LINE_MAX = 500;
export const MEETING_MAX_LINES = 2000;

/** A caption line sent by its speaker, only while their call is business. */
export const TranscriptLineSend = z.object({ callId: z.string().min(1).max(80), text: z.string().trim().min(1).max(LINE_MAX) }).strict();
export type TranscriptLineSend = z.infer<typeof TranscriptLineSend>;

export type TranscriptLine = { speakerId: string; speaker: string; text: string; at: number };

/** What the extractor is shown: the clients it may place topics on, with their records. */
export type MeetingContext = {
  /** YYYY-MM-DD of the meeting, for dates like "5 Feb". */
  today: string;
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

export type CheckedProposal = ProposalOut & { kind: ChangeKind };
export type CheckedTopic = Omit<MeetingExtraction["topics"][number], "proposals"> & { projectId: string | null; proposals: CheckedProposal[] };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATUS: Partial<Record<ChangeTarget, readonly string[]>> = {
  task: ["todo", "in_progress", "blocked", "done"],
  milestone: ["upcoming", "done", "missed"],
  promise: ["open", "kept", "broken"],
};

/**
 * Keep only what the records support: a topic's client must be one it was shown (else the topic
 * goes unplaced), line numbers must exist, and each proposal must name a record of that client,
 * set only allowed fields with valid values, and (for new tasks and promises) belong to it. An
 * unplaced topic keeps its proposals for whoever places it.
 */
export function checkExtraction(raw: MeetingExtraction, context: MeetingContext, lineCount: number): { summary: string; topics: CheckedTopic[] } {
  const topics = raw.topics.map((topic): CheckedTopic => {
    const client = context.clients.find((c) => c.id === topic.clientId) ?? null;
    const lines = [...new Set(topic.lines.filter((n) => n < lineCount))].sort((a, b) => a - b);
    const proposals: CheckedProposal[] = [];
    for (const p of topic.proposals) {
      const checked = checkProposal(p, client);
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

function checkProposal(p: ProposalOut, client: MeetingContext["clients"][number] | null): CheckedProposal | null {
  if (p.action === "delete" || p.target === "client" || p.target === "project") return null; // meetings never delete or rename
  const fields = { ...p.fields };
  for (const key of Object.keys(fields)) if (!ALLOWED_FIELDS[p.target].includes(key) || key === "owner_id") delete fields[key];
  if ("due_date" in fields && fields.due_date !== null && !DATE.test(fields.due_date)) return null;
  if ("status" in fields && !(STATUS[p.target] ?? []).includes(String(fields.status))) return null;
  if (Object.keys(fields).length === 0) return null;
  if (p.action === "create") {
    if (p.target === "promise") {
      if (!fields.text) return null;
      if (client) fields.client_id = client.id; else delete fields.client_id;
    } else if (p.target === "task") {
      if (!fields.title) return null;
      const project = client?.projects.find((x) => x.id === fields.project_id) ?? client?.projects[0];
      if (client && !project) return null;
      if (project) fields.project_id = project.id; else delete fields.project_id;
    } else {
      return null;
    }
    return { ...p, targetId: null, fields, kind: changeKind(p.target, "create", fields) };
  }
  if (!p.targetId) return null;
  if (client) {
    const known =
      p.target === "promise" ? client.promises.some((x) => x.id === p.targetId)
      : p.target === "milestone" ? client.projects.some((x) => x.milestones.some((m) => m.id === p.targetId))
      : client.projects.some((x) => x.tasks.some((t) => t.id === p.targetId));
    if (!known) return null;
  }
  delete fields.project_id;
  delete fields.client_id;
  if (Object.keys(fields).length === 0) return null;
  return { ...p, fields, kind: changeKind(p.target, "update", fields) };
}
