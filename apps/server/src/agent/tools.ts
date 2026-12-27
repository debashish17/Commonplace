import type postgres from "postgres";
import { ProposeArgs, isDay, type AgentProposal, type AgentStep, type AskSource, type Retrieved } from "@office/shared";
import { asPerson } from "../access/asPerson.js";
import { faultOf, search, type AskDeps } from "../ask/pipeline.js";
import { recordText, valuesText, type Names } from "../ask/docs.js";
import { asItWas } from "../ask/history.js";
import { listed } from "../ask/lists.js";
import { happenedDay } from "../clock.js";
import { briefLines, buildBrief, recentMeetings, waitingNote } from "./brief.js";

/**
 * Ada's tools (M8). Each reads as the person asking (row-level security), and numbers the records
 * it returns so she can cite them and point at them. The only write is propose_change, which
 * always waits for approval.
 */
export type Ctx = {
  deps: AskDeps;
  /** The asker's office. */
  office: string;
  personId: string;
  name: string;
  today: string;
  /** What the person asked, in their words: kept with every change proposed for it. */
  asked: string;
  retrieved: Retrieved[];
  proposed: AgentProposal[];
  /** Changes already proposed in this run, so a repeated step does not file them twice. */
  filed: Set<string>;
  steps: string[];
  /** M12: the connector the person works through ("Claude"), when it is not Ada. */
  via?: string;
};

type Numbered = { n: number; kind: string; title: string; text: string };

export function addSources(ctx: Ctx, items: Retrieved[]): Numbered[] {
  return items.map(({ kind, refId, clientId, title, text }) => {
    let i = ctx.retrieved.findIndex((x) => x.kind === kind && x.refId === refId && x.title === title);
    if (i < 0) i = ctx.retrieved.push({ kind, refId, clientId, title, text }) - 1;
    return { n: i + 1, kind, title, text };
  });
}

/** Keep only [n] citations that exist, and list the cited sources as 1, 2, 3 in order of use. */
export function cited(ctx: Ctx, reply: string): { reply: string; sources: AskSource[] } {
  const used: number[] = [];
  const text = reply.replace(/\[(\d+(?:\s*,\s*\d+)*)\]/g, (_m, list: string) => {
    const ns = list.split(",").map(Number).filter((n) => n >= 1 && n <= ctx.retrieved.length);
    for (const n of ns) if (!used.includes(n)) used.push(n);
    return ns.map((n) => `[${used.indexOf(n) + 1}]`).join("");
  });
  return {
    reply: text.replace(/ +([.,;])/g, "$1").trim(),
    sources: used.map((n, i) => {
      const { kind, refId, clientId, title, text: body } = ctx.retrieved[n - 1];
      return { n: i + 1, kind, refId, clientId, title, text: body };
    }),
  };
}

/** A draft is for the client to read: the numbers of our records stay out of it, also when the model writes them in. */
export function unmarked<T extends { title: string; body: string }>(draft: T): T {
  const clean = (s: string) => s.replace(/[ \t]*\[\d+(?:\s*,\s*\d+)*\]/g, "");
  return { ...draft, title: clean(draft.title), body: clean(draft.body) };
}

export type ClientRow = { id: string; name: string; status: string; contact_name: string | null; contact_role: string | null; contact_email: string | null };

export const visibleClients = (ctx: Ctx): Promise<ClientRow[]> =>
  asPerson(ctx.deps.sql, ctx.personId, async (tx) => [...(await tx<ClientRow[]>`select id, name, status, contact_name, contact_role, contact_email from public.clients order by name`)]);

export const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Clients a text may mean: those whose whole name it holds, or every one it could be short for. */
export function matchClients<T extends { name: string }>(clients: T[], said: string): T[] {
  const q = said.toLowerCase().trim();
  if (!q) return [];
  // The longest first, so that "Acme Labs" does not also count as "Acme".
  let rest = q;
  const whole = new Set<string>();
  for (const name of [...new Set(clients.map((c) => c.name.toLowerCase()))].sort((a, b) => b.length - a.length)) {
    const without = rest.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped(name)}(?![\\p{L}\\p{N}])`, "gu"), " ");
    if (without !== rest) whole.add(name);
    rest = without;
  }
  if (whole.size) return clients.filter((c) => whole.has(c.name.toLowerCase()));
  const words = new Set(q.replace(/['’]s\b/g, "").match(/[\p{L}\p{N}]+/gu) ?? []);
  return clients.filter((c) => {
    const name = c.name.toLowerCase();
    return name.includes(q) || words.has(name.match(/[\p{L}\p{N}]+/u)?.[0] ?? "");
  });
}

export type ClientFacts = {
  client: ClientRow;
  projects: { id: string; name: string }[];
  milestones: postgres.Row[];
  tasks: postgres.Row[];
  promises: postgres.Row[];
  pending: postgres.Row[];
  topics: postgres.Row[];
  timeline: postgres.Row[];
  names: Names;
};

/** What the person may see about a client: open work, what waits, and what happened lately. */
export function clientFacts(ctx: Ctx, client: ClientRow): Promise<ClientFacts> {
  return asPerson(ctx.deps.sql, ctx.personId, async (tx) => {
    const projects = await tx<{ id: string; name: string }[]>`select id, name from public.projects where client_id = ${client.id} order by name`;
    const people = new Map((await tx`select id, name from public.people`).map((p) => [p.id as string, p.name as string]));
    return {
      client,
      projects: [...projects],
      milestones: await tx`select m.* from public.milestones m join public.projects p on p.id = m.project_id where p.client_id = ${client.id} and m.status = 'upcoming' order by m.due_date nulls last limit 15`,
      tasks: await tx`select t.* from public.tasks t join public.projects p on p.id = t.project_id where p.client_id = ${client.id} and t.status <> 'done' order by t.due_date nulls last, t.created_at limit 30`,
      promises: await tx`select * from public.promises where client_id = ${client.id} and status = 'open' order by due_date nulls last limit 15`,
      pending: await tx`select * from public.changes where client_id = ${client.id} and status = 'pending' order by created_at desc limit 10`,
      topics: await tx`select t.id, t.summary, m.ended_at from public.meeting_topics t join public.meetings m on m.id = t.meeting_id where t.client_id = ${client.id} order by m.ended_at desc limit 2`,
      timeline: await tx`select id, text, at from public.timeline where client_id = ${client.id} order by at desc limit 8`,
      names: {
        client: () => client.name,
        project: (id) => projects.find((p) => p.id === id)?.name ?? "a project",
        person: (id) => people.get(id ?? ""),
      },
    };
  });
}

/** Those facts as numbered sources. */
export function factSources(ctx: Ctx, f: ClientFacts): Numbered[] {
  const src = (kind: Retrieved["kind"], refId: string, t: { title: string; body: string }): Retrieved => ({ kind, refId, clientId: f.client.id, title: t.title, text: t.body });
  const rec = (kind: "client" | "milestone" | "task" | "promise") => (r: Record<string, unknown>) => src(kind, String(r.id), recordText(kind, r, f.client.id, f.names));
  return addSources(ctx, [
    rec("client")(f.client),
    ...f.projects.map((p) => src("project", p.id, { title: `${p.name} (project)`, body: `${p.name} is a project for ${f.client.name}.` })),
    ...f.milestones.map(rec("milestone")),
    ...f.tasks.map(rec("task")),
    ...f.promises.map(rec("promise")),
    ...f.pending.map((c) => src("change", c.id, { title: "Change waiting for approval", body: `Waiting for approval, not applied: ${c.summary}. ${valuesText(c as never, f.names)}.` })),
    ...f.topics.map((t) => src("topic", t.id, { title: `Meeting about ${f.client.name}`, body: `Meeting on ${happenedDay(t.ended_at)}: ${t.summary}` })),
    ...f.timeline.map((l) => src("timeline", l.id, { title: `${f.client.name} timeline`, body: `${happenedDay(l.at)}: ${l.text}` })),
  ]);
}

/** Run one tool. A refusal or a bad argument comes back as an error for Ada to read. */
export async function runTool(ctx: Ctx, step: AgentStep & { type: "tool" }): Promise<unknown> {
  const args = step.args as Record<string, unknown>;
  ctx.steps.push(step.tool);
  switch (step.tool) {
    case "search_records": {
      const query = String(args.query ?? "").trim().slice(0, 300);
      if (query.length < 2) return { error: "give a query" };
      const hits = await search(ctx.deps, ctx.personId, query, 8);
      const day = isDay(args.as_of) && args.as_of < ctx.today ? args.as_of : null;
      return addSources(ctx, day ? await asPerson(ctx.deps.sql, ctx.personId, (tx) => asItWas(tx, hits, day)) : hits);
    }
    case "list_records": {
      const list = await asPerson(ctx.deps.sql, ctx.personId, (tx) => listed(tx, String(args.question ?? "").slice(0, 300), ctx.today, ctx.personId));
      return list ? { list: list.words, records: addSources(ctx, list.hits) } : { error: "that is no question for a list, or it names nobody on record: use search_records" };
    }
    case "client_context": {
      const clients = await visibleClients(ctx);
      const found = matchClients(clients, String(args.client ?? ""));
      if (!found.length) return { error: "no client they may see has that name", clients: clients.map((c) => c.name) };
      if (found.length > 1) return { error: "several clients have that name: ask which one is meant", clients: found.map((c) => c.name) };
      const facts = await clientFacts(ctx, found[0]);
      return { client: found[0].name, contact: found[0].contact_name, contactRole: found[0].contact_role, records: factSources(ctx, facts) };
    }
    case "open_meetings":
      return asPerson(ctx.deps.sql, ctx.personId, async (tx) => {
        const meetings = await recentMeetings(tx, 5);
        const topics = meetings.length ? await tx`select id, client_id, meeting_id, title, summary from public.meeting_topics where meeting_id in ${tx(meetings.map((m) => m.id))}` : [];
        return meetings.map((m) => ({
          ended: happenedDay(m.ended_at),
          summary: `${m.summary}${waitingNote(m.waiting)}`,
          topics: addSources(ctx, topics.filter((t) => t.meeting_id === m.id).map((t) => ({ kind: "topic", refId: t.id, clientId: t.client_id, title: t.title, text: `Meeting on ${happenedDay(m.ended_at)}: ${t.summary}` }))),
        }));
      });
    case "my_day": {
      const brief = await buildBrief(ctx.deps.sql, ctx.personId, ctx.today);
      const ids = [...brief.tasks, ...brief.promisesDue].map((r) => r.id);
      const docs = await asPerson(ctx.deps.sql, ctx.personId, (tx) => tx`select kind, ref_id, client_id, title, body from public.search_docs where ref_id = any(${ids}::uuid[]) and kind in ('task', 'promise') and part = 0`);
      // Only what a line names gets a number.
      return briefLines(brief, (id) => {
        const d = docs.find((x) => x.ref_id === id);
        return d ? ` [${addSources(ctx, [{ kind: d.kind, refId: d.ref_id, clientId: d.client_id, title: d.title, text: d.body }])[0].n}]` : "";
      });
    }
    case "propose_change":
      return propose(ctx, args);
  }
}

export async function propose(ctx: Ctx, raw: unknown): Promise<unknown> {
  const parsed = ProposeArgs.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  const { target, action, summary } = parsed.data;
  const fields: Record<string, string | null> = { ...parsed.data.fields };

  const owner = fields.owner;
  delete fields.owner;
  if (typeof owner === "string" && owner.trim()) {
    const people = await asPerson(ctx.deps.sql, ctx.personId, (tx) => tx`select id, name from public.people where role <> 'guest'`);
    const q = owner.toLowerCase().trim();
    const said = q === "me" || q === "i" ? people.filter((p) => p.id === ctx.personId) : people.filter((p) => p.name.toLowerCase() === q);
    const found = said.length ? said : people.filter((p) => p.name.toLowerCase().split(" ")[0] === q.split(" ")[0]);
    if (found.length !== 1) return { error: found.length ? "several people have that name" : "nobody on the team has that name", people: (found.length ? found : people).map((p) => p.name) };
    fields.owner_id = found[0].id;
  }

  let targetId: string | null = null;
  if (action === "update") {
    const record = ctx.retrieved[(parsed.data.record ?? 0) - 1];
    if (!record) return { error: `give "record": the number [n] of the ${target} to change, from search_records or client_context` };
    if (record.kind !== target) return { error: `record ${parsed.data.record} is a ${record.kind}, not a ${target}` };
    targetId = record.refId;
  } else {
    const clients = matchClients(await visibleClients(ctx), parsed.data.client ?? "");
    if (clients.length !== 1) return { error: clients.length ? "several clients have that name: ask which one is meant" : `give "client": the client it is for`, clients: clients.map((c) => c.name) };
    if (target === "promise") fields.client_id = clients[0].id;
    else {
      const { projects } = await clientFacts(ctx, clients[0]);
      const named = parsed.data.project?.toLowerCase();
      const found = named ? projects.filter((p) => p.name.toLowerCase().includes(named)) : projects;
      if (found.length !== 1) return { error: projects.length ? `give "project": one of ${clients[0].name}'s projects` : `${clients[0].name} has no project yet`, projects: projects.map((p) => p.name) };
      fields.project_id = found[0].id;
    }
  }
  return file(ctx, { target, action, targetId, fields, summary });
}

/** File a change for approval, once. */
export async function file(ctx: Ctx, ch: { target: string; action: string; targetId: string | null; fields: Record<string, string | null>; summary: string }): Promise<unknown> {
  const key = JSON.stringify([ch.target, ch.action, ch.targetId, Object.entries(ch.fields).sort()]);
  if (ctx.filed.has(key)) return { proposed: ch.summary, status: "already waiting for approval" };
  try {
    const [row] = await asPerson(ctx.deps.sql, ctx.personId, (tx) =>
      tx`select status, kind, summary from public.propose_ai_change(${ch.target}, ${ch.action}, ${ch.targetId}, ${tx.json(ch.fields)}, ${ch.summary}, ${`${ctx.name}, ${ctx.via ? `in ${ctx.via}` : "to Ada"}: ${ctx.asked}`.slice(0, 400)})`, true);
    ctx.filed.add(key);
    ctx.proposed.push({ summary: row.summary, status: row.status, kind: row.kind });
    return { proposed: row.summary, status: "waiting for approval" };
  } catch (e) {
    // The database's own checks speak plainly ("cannot set …", "forbidden"); anything else does not leave here.
    const code = faultOf(e);
    return { error: e instanceof Error && /^code (?:42501|22023)$/.test(code) ? e.message : "could not propose that" };
  }
}
