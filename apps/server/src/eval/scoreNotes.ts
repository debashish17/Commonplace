import type { CheckedProposal, CheckedTopic } from "@office/shared";
import type { Expected, NotesCase } from "./meetings.js";

/**
 * Scoring the meeting notes (pure; scoreNotes.test.ts). Strict on purpose: a proposal counts only
 * on the right client, for the right record, with the right values and no value nobody mentioned.
 * What waits in an approval list costs somebody's attention, so a wrong one is as bad as a miss.
 */
export type NotesScore = {
  id: string; split: string; about: string;
  /** Changes a careful person would propose, and how many of them are there. */
  wanted: number; found: number;
  /** Changes proposed on a client's records, and how many of them are wrong. */
  proposed: number; wrong: number;
  clientsWanted: number; clientsFound: number; clientsWrong: number;
  /** Everything wanted, and nothing more. */
  exact: boolean;
  /** The reason somebody gave is in the notes; null when nobody gave one. */
  whyKept: boolean | null;
  notes: string[];
  ms: number; by: string;
};

/** Values that change nothing, or say in other words what was asked for. */
const FREE = new Set(["note", "project_id", "client_id"]);
const DEFAULT: Record<string, string> = { task: "todo", promise: "open", milestone: "upcoming" };
/** A change somebody has to decide on, wherever it came from. */
export type Filed = Pick<CheckedProposal, "target" | "action" | "targetId" | "fields">;
const nameOf = (p: Filed) => String(p.fields.title ?? p.fields.text ?? p.fields.name ?? "").toLowerCase();

export function fits(p: Filed, clientId: string, e: Expected): boolean {
  if (clientId !== e.client || p.target !== e.target || p.action !== e.action) return false;
  if (e.action === "create" ? !(e.says ?? []).every((w) => nameOf(p).includes(w)) : p.targetId !== e.record) return false;
  if (!Object.entries(e.fields ?? {}).every(([k, v]) => p.fields[k] === v)) return false;
  return Object.entries(p.fields).every(([k, v]) =>
    k in (e.fields ?? {}) || (e.may ?? []).includes(k) || FREE.has(k)
    || (e.action === "create" && (["title", "text", "name"].includes(k) || (k === "status" && v === DEFAULT[e.target]))));
}

export function scoreNotes(c: NotesCase, topics: CheckedTopic[], ms: number, by: string): NotesScore {
  const placed = topics.filter((t) => t.clientId).flatMap((t) => t.proposals.map((p) => ({ p, client: t.clientId! })));
  const open = [...c.expected];
  const wrong: string[] = [];
  let fair = 0;
  for (const { p, client } of placed) {
    const i = open.findIndex((e) => fits(p, client, e));
    if (i >= 0) open.splice(i, 1);
    else if ((c.optional ?? []).some((e) => fits(p, client, e))) fair += 1;
    else wrong.push(`${client}: ${p.action} ${p.target} ${p.targetId ?? nameOf(p)} ${JSON.stringify(p.fields)}`);
  }
  const about = new Set(topics.map((t) => t.clientId).filter((x): x is string => Boolean(x)));
  const written = topics.filter((t) => t.clientId && c.clients.includes(t.clientId)).map((t) => t.summary.toLowerCase()).join(" ");
  const whyKept = c.why ? c.why.some((w) => written.includes(w)) : null;
  const clientsWrong = [...about].filter((x) => !c.clients.includes(x) && !(c.also ?? []).includes(x)).length;
  return {
    id: c.id, split: c.split, about: c.about,
    wanted: c.expected.length, found: c.expected.length - open.length,
    proposed: placed.length - fair, wrong: wrong.length,
    clientsWanted: c.clients.length, clientsFound: c.clients.filter((x) => about.has(x)).length, clientsWrong,
    exact: open.length === 0 && wrong.length === 0, whyKept,
    notes: [...open.map((e) => `missed ${e.client}: ${e.action} ${e.target} ${e.record ?? e.says?.join(" ")} ${JSON.stringify(e.fields ?? {})}`), ...wrong.map((w) => `wrong ${w}`)],
    ms, by,
  };
}

const pct = (n: number, d: number) => (d ? Math.round((1000 * n) / d) / 10 : null);
const sum = (rows: NotesScore[], of: (r: NotesScore) => number) => rows.reduce((s, r) => s + of(r), 0);

export function summarizeNotes(rows: NotesScore[]) {
  const [wanted, found, proposed, wrong] = [sum(rows, (r) => r.wanted), sum(rows, (r) => r.found), sum(rows, (r) => r.proposed), sum(rows, (r) => r.wrong)];
  const quiet = rows.filter((r) => r.wanted === 0);
  return {
    meetings: rows.length, exact: rows.filter((r) => r.exact).length,
    wanted, found, recall: pct(found, wanted), proposed, right: proposed - wrong, precision: pct(proposed - wrong, proposed),
    quiet: quiet.length, keptQuiet: quiet.filter((r) => r.proposed === 0).length,
    reasons: rows.filter((r) => r.whyKept !== null).length, reasonsKept: rows.filter((r) => r.whyKept).length,
    clientsWanted: sum(rows, (r) => r.clientsWanted), clientsFound: sum(rows, (r) => r.clientsFound), clientsWrong: sum(rows, (r) => r.clientsWrong),
    fallbacks: rows.filter((r) => r.by === "fixture").length,
  };
}
