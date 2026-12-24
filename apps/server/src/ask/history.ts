import type postgres from "postgres";
import { longDay } from "@office/shared";
import { happenedDay, happenedOn } from "../clock.js";
import { recordText, valuesText, type Names } from "./docs.js";
import type { Hit } from "./retrieve.js";

/**
 * How records stood on a past day (docs/rethink/REVIEW.md, AI gap 2). Every change to a record is
 * an approved proposed change that kept the values it replaced, so the past is worked out, never
 * guessed: start from the record as it is and undo, newest first, what was approved after that
 * day. Read as the asker, like everything else. A null day means before any change.
 */
const TABLE = { client: "clients", milestone: "milestones", task: "tasks", promise: "promises" } as const;
type Kind = keyof typeof TABLE;
const hasPast = (h: Hit): h is Hit & { kind: Kind } => h.kind in TABLE;

/** The past of at most this many records; the rest of the hits stay as they are. */
const MAX_RECORDS = 6;

export async function asItWas(tx: postgres.TransactionSql, hits: Hit[], day: string | null): Promise<Hit[]> {
  const names = await namesFor(tx);
  const on = day ? `As of ${longDay(day)}` : "Originally";
  const past: Hit[] = [];
  for (const h of hits.filter(hasPast).slice(0, MAX_RECORDS)) {
    const [now] = await tx`select to_jsonb(r) as row, r.created_at from ${tx(`public.${TABLE[h.kind]}`)} r where r.id = ${h.refId}`;
    if (!now) continue;
    const title = `${h.title}, ${day ? `as of ${longDay(day)}` : "originally"}`;
    if (day && happenedOn(now.created_at) > day) {
      past.push({ ...h, title, text: `${on}: not on record yet. It was added on ${happenedDay(now.created_at)}.` });
      continue;
    }
    const changes = await tx`
      select target, action, fields, before, decided_at, decided_by from public.changes
      where target = ${h.kind} and target_id = ${h.refId} and status = 'approved' and action = 'update' order by decided_at desc`;
    const undone = changes.filter((c) => !day || happenedOn(c.decided_at) > day);
    const row: Record<string, unknown> = { ...(now.row as object) };
    for (const c of undone) {
      const before = (c.before ?? {}) as Record<string, unknown>;
      for (const field of Object.keys((c.fields ?? {}) as object)) row[field] = before[field] ?? null;
    }
    const then = recordText(h.kind, row, h.clientId, names);
    const since = [...undone].reverse().map((c) => {
      const by = names.person(c.decided_by);
      return `${valuesText(c as never, names)} (${happenedDay(c.decided_at)}${by ? `, ${by}` : ""})`;
    });
    past.push({ ...h, title, text: `${on}: ${then.body}${since.length ? ` Changed since: ${since.join("; ")}.` : " Not changed since."}` });
  }
  return [...past, ...hits];
}

async function namesFor(tx: postgres.TransactionSql): Promise<Names> {
  const byId = (rows: postgres.Row[]) => new Map(rows.map((r) => [r.id as string, r.name as string]));
  const clients = byId(await tx`select id, name from public.clients`);
  const projects = byId(await tx`select id, name from public.projects`);
  const people = byId(await tx`select id, name from public.people`);
  return { client: (id) => clients.get(id ?? "") ?? "a client", project: (id) => projects.get(id ?? "") ?? "a project", person: (id) => people.get(id ?? "") };
}
