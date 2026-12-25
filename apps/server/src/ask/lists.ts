import type postgres from "postgres";
import { listAsked, type Known, type ListAsked } from "@office/shared";
import { officeZone } from "../clock.js";
import type { Hit } from "./retrieve.js";

/**
 * Every record that fits a question asking for a list (packages/shared/src/ask/lists.ts reads the
 * question), looked up in the records themselves as the asker: row-level security decides what
 * there is, so a list never leaves something out, nor hints at what the asker may not see.
 */
export type Listed = {
  /** What was looked up, and how many there are: "tasks blocked, for Acme Co (3)". */
  words: string;
  hits: Hit[];
};

/** More than this helps nobody in an answer; the words then say how many there are. */
const LIST_MAX = 40;
/** Records found by searching that still come after a list: they may explain it. */
const ALSO = 4;

/** The list first, then what else was found. */
export function withListed(list: Listed, found: Hit[], k = 12): Hit[] {
  const has = new Set(list.hits.map((h) => `${h.kind} ${h.refId}`));
  return [...list.hits, ...found.filter((h) => !has.has(`${h.kind} ${h.refId}`)).slice(0, Math.max(ALSO, k - list.hits.length))];
}

export async function listed(tx: postgres.TransactionSql, question: string, today: string, personId: string): Promise<Listed | null> {
  const names = await tx<{ kind: string; id: string; name: string; client_id: string | null }[]>`
    select 'person' as kind, id, name, null::uuid as client_id from public.people
    union all select 'client', id, name, null from public.clients
    union all select 'project', id, name, client_id from public.projects`;
  const of = (kind: string) => names.filter((n) => n.kind === kind);
  const known: Known = { people: of("person"), clients: of("client"), projects: of("project").map((p) => ({ id: p.id, name: p.name, clientId: p.client_id! })) };
  const asked = listAsked(question, today, personId, known);
  return asked ? lookUp(tx, asked) : null;
}

export async function lookUp(tx: postgres.TransactionSql, a: ListAsked): Promise<Listed> {
  const [clients, projects] = [a.clients.length ? a.clients : null, a.projects.length ? a.projects : null];
  const state = (kind: ListAsked["kinds"][number], column: string) => (a.states[kind] ? tx`and ${tx(column)} = any(${a.states[kind]!})` : tx``);
  const due = (column: string) => tx`${a.from ? tx`and ${tx(column)} >= ${a.from}::date` : tx``} ${a.to ? tx`and ${tx(column)} <= ${a.to}::date` : tx``}`;
  const inProject = tx`${projects ? tx`and p.id = any(${projects}::uuid[])` : clients ? tx`and p.client_id = any(${clients}::uuid[])` : tx``}`;
  const ofClient = (column: string) => (clients ? tx`and ${tx(column)} = any(${clients}::uuid[])` : tx``);
  const day = (at: string) => tx`(${tx(at)} at time zone ${officeZone()})::date`;

  // Each part gives a record's kind and id, and what to sort it by.
  const part = {
    task: () => tx`select 'task' as kind, r.id, r.due_date::text as at from public.tasks r join public.projects p on p.id = r.project_id
      where true ${state("task", "r.status")} ${a.owner ? tx`and r.owner_id = ${a.owner}` : tx``} ${due("r.due_date")} ${inProject}`,
    milestone: () => tx`select 'milestone' as kind, r.id, r.due_date::text as at from public.milestones r join public.projects p on p.id = r.project_id
      where true ${state("milestone", "r.status")} ${due("r.due_date")} ${inProject}`,
    promise: () => tx`select 'promise' as kind, r.id, r.due_date::text as at from public.promises r
      where true ${state("promise", "r.status")} ${a.owner ? tx`and r.owner_id = ${a.owner}` : tx``} ${due("r.due_date")} ${ofClient("r.client_id")}`,
    client: () => tx`select 'client' as kind, r.id, r.name as at from public.clients r
      where true ${state("client", "r.status")} ${ofClient("r.id")}
      ${a.owner ? tx`and exists (select 1 from public.client_team t where t.client_id = r.id and t.person_id = ${a.owner} ${a.leads ? tx`and t.is_lead` : tx``})` : tx``}`,
    project: () => tx`select 'project' as kind, p.id, p.name as at from public.projects p where true ${inProject}`,
    change: () => tx`select 'change' as kind, r.id, r.created_at::text as at from public.changes r
      where true ${state("change", "r.status")} ${a.owner ? tx`and r.proposed_by = ${a.owner}` : tx``} ${projects ? tx`and r.project_id = any(${projects}::uuid[])` : ofClient("r.client_id")}`,
    event: () => tx`select 'timeline' as kind, r.id, r.at::text as at from public.timeline r left join public.changes ch on ch.id = r.change_id
      where true ${a.from ? tx`and ${day("r.at")} >= ${a.from}::date` : tx``} ${a.to ? tx`and ${day("r.at")} <= ${a.to}::date` : tx``}
      ${a.owner ? tx`and (r.actor_id = ${a.owner} or ch.proposed_by = ${a.owner})` : tx``} ${projects ? tx`and r.project_id = any(${projects}::uuid[])` : ofClient("r.client_id")}`,
  };
  const all = a.kinds.map((k) => part[k]()).reduce((x, y) => tx`${x} union all ${y}`);
  const rows = await tx`
    with fits as (${all}), counted as (select *, count(*) over ()::int as n from fits)
    select d.kind, d.ref_id, d.client_id, d.title, d.body, c.name as owner, f.n
    from counted f join public.search_docs d on d.kind = f.kind and d.ref_id = f.id and d.part = 0 left join public.clients c on c.id = d.client_id
    order by ${a.kinds[0] === "event" || a.kinds[0] === "change" ? tx`f.at desc` : tx`f.at nulls last`}, d.ref_id limit ${LIST_MAX}`;
  const n = (rows[0]?.n as number | undefined) ?? 0;
  return {
    words: `${a.words} (${n > LIST_MAX ? `the first ${LIST_MAX} of ${n}` : n})`,
    hits: rows.map((r) => ({ kind: r.kind, refId: r.ref_id, clientId: r.client_id, title: r.title, text: r.body, owner: r.owner, exact: true, listed: true, score: 1 })),
  };
}
