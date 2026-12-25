import { createHash } from "node:crypto";
import type postgres from "postgres";
import { changedRecordName, fieldChanges, type ChangeAction, type ChangeTarget, type SourceKind } from "@office/shared";
import { dueDay, happenedDay, officeZone } from "../clock.js";
import { chunks } from "../documents/extract.js";
import { batches, markOf, oneAtATime, setMark, versions } from "../sync.js";
import { vectorLiteral, type Embedder } from "./embed.js";

/**
 * The search index (M6): one short, plain text per record, and several for a long document,
 * synced into search_docs. Nothing happens when nothing changed, and only changed texts are
 * embedded again. The server writes it with its own connection; people read it through row-level
 * security that follows each record.
 */
export type Doc = { kind: SourceKind; refId: string; part: number; clientId: string | null; projectId: string | null; meetingId: string | null; title: string; body: string };

const human = (s: string) => s.replace(/_/g, " ");

/** Names a record's text needs, by id. */
export type Names = { client: (id: string | null) => string; project: (id: string | null) => string; person: (id: string | null) => string | undefined };

/** A client, milestone, task or promise as one plain text; also used for how it stood on a past day. */
export function recordText(kind: "client" | "milestone" | "task" | "promise", r: Record<string, unknown>, clientId: string | null, names: Names): { title: string; body: string } {
  const client = names.client(clientId);
  const project = names.project((r.project_id as string | undefined) ?? null);
  const status = human(String(r.status));
  switch (kind) {
    case "client":
      return {
        title: `${r.name} (client)`,
        body: `${r.name} is a client. Status: ${status}.${r.contact_name ? ` Contact: ${r.contact_name}${r.contact_role ? `, ${r.contact_role}` : ""}${r.contact_email ? ` (${r.contact_email})` : ""}.` : " No contact on record."}`,
      };
    case "milestone":
      return { title: `Milestone: ${r.name}`, body: `Milestone "${r.name}" of ${project} (${client}): ${r.due_date ? `due ${dueDay(r.due_date)}` : "no date"}, ${status}.` };
    case "task": {
      const owner = names.person((r.owner_id as string | null) ?? null);
      return { title: `Task: ${r.title}`, body: `Task "${r.title}" on ${project} (${client}): ${status}${owner ? `, owner ${owner}` : ""}${r.due_date ? `, due ${dueDay(r.due_date)}` : ""}.${r.note ? ` Note: ${r.note}` : ""}` };
    }
    case "promise": {
      const owner = names.person((r.owner_id as string | null) ?? null);
      return { title: `Promise to ${client}`, body: `We promised ${client}: ${r.text} (${status}${r.due_date ? `, due ${dueDay(r.due_date)}` : ""}${owner ? `, owner ${owner}` : ""}).` };
    }
  }
}

/** "Due date: 5 Jan 2027 → 8 Jan 2027" for a change, from its values. */
export function valuesText(ch: { target: string; action: string; fields: unknown; before: unknown }, names: Names): string {
  const values = fieldChanges(
    { target: ch.target as ChangeTarget, action: ch.action as ChangeAction, fields: (ch.fields ?? {}) as Record<string, unknown>, before: ch.before as Record<string, unknown> | null },
    (id) => names.person(id),
  );
  return values.map((v) => `${v.label}: ${ch.action === "create" ? v.to ?? "none" : `${v.from ?? "none"} → ${v.to ?? "none"}`}`).join("; ");
}

export async function buildDocs(sql: postgres.Sql, office: string): Promise<Doc[]> {
  const docs: Doc[] = [];
  const add = (kind: SourceKind, refId: string, at: { clientId?: string | null; projectId?: string | null; meetingId?: string | null }, title: string, body: string) =>
    docs.push({ kind, refId, part: 0, clientId: at.clientId ?? null, projectId: at.projectId ?? null, meetingId: at.meetingId ?? null, title, body });

  const ours = sql`select id from public.clients where office_id = ${office}`;
  const ourProjects = sql`select id from public.projects where client_id in (${ours})`;
  const [team, clients, projects, people, milestones, tasks, promises, timeline, topics, changes, brain] = await Promise.all([
    sql`select t.client_id, t.is_lead, p.name from public.client_team t join public.people p on p.id = t.person_id where t.client_id in (${ours}) order by p.name`,
    sql`select id, name, status, contact_name, contact_role, contact_email from public.clients where office_id = ${office}`,
    sql`select id, client_id, name from public.projects where client_id in (${ours})`,
    sql`select id, name from public.people where office_id = ${office}`,
    sql`select id, project_id, name, due_date, status from public.milestones where project_id in (${ourProjects})`,
    sql`select id, project_id, title, status, due_date, note, owner_id from public.tasks where project_id in (${ourProjects})`,
    sql`select id, client_id, text, status, due_date, owner_id from public.promises where client_id in (${ours})`,
    sql`select id, client_id, project_id, kind, text, at, actor_id, change_id from public.timeline where client_id in (${ours})`,
    sql`select t.id, t.client_id, t.project_id, t.meeting_id, t.summary, m.ended_at from public.meeting_topics t join public.meetings m on m.id = t.meeting_id where m.office_id = ${office} and t.client_id is not null`,
    sql`select id, client_id, project_id, target, action, fields, before, summary, source, status, kind, proposed_by, decided_by, decided_at, created_at from public.changes where client_id in (${ours})`,
    // What people wrote in the brain, and noted room chat. The AI's other lines repeat the records.
    sql`select l.id, l.text, l.client_id, l.project_id, p.title from public.brain_lines l join public.brain_pages p on p.id = l.page_id
        where p.office_id = ${office} and not l.hidden and (l.author = 'person' or l.source_kind = 'chat')`,
  ]);
  const clientName = new Map(clients.map((c) => [c.id as string, c.name as string]));
  const projectOf = new Map(projects.map((p) => [p.id as string, p]));
  const personName = new Map(people.map((p) => [p.id as string, p.name as string]));
  const names: Names = {
    client: (id) => clientName.get(id ?? "") ?? "a client",
    project: (id) => (projectOf.get(id ?? "")?.name as string | undefined) ?? "a project",
    person: (id) => personName.get(id ?? ""),
  };
  const who = (id: unknown) => personName.get(String(id ?? "")) ?? "someone who left";

  for (const c of clients) {
    const t = recordText("client", c, c.id, names);
    const ours = team.filter((m) => m.client_id === c.id);
    const [lead, rest] = [ours.find((m) => m.is_lead)?.name as string | undefined, ours.filter((m) => !m.is_lead).map((m) => m.name as string)];
    add("client", c.id, { clientId: c.id }, t.title, `${t.body} Our team: ${lead ? `${lead} leads` : "nobody leads yet"}${rest.length ? `, with ${rest.join(", ")}` : ""}.`);
  }
  for (const p of projects) add("project", p.id, { clientId: p.client_id, projectId: p.id }, `${p.name} (project)`, `${p.name} is a project for ${names.client(p.client_id)}.`);
  for (const [kind, rows] of [["milestone", milestones], ["task", tasks]] as const) {
    for (const r of rows) {
      const clientId = projectOf.get(r.project_id)!.client_id as string;
      const t = recordText(kind, r, clientId, names);
      add(kind, r.id, { clientId, projectId: r.project_id }, t.title, t.body);
    }
  }
  for (const p of promises) {
    const t = recordText("promise", p, p.client_id, names);
    add("promise", p.id, { clientId: p.client_id }, t.title, t.body);
  }

  const place = (r: postgres.Row) => `${names.client(r.client_id)}${r.project_id && projectOf.has(r.project_id) ? ` (${names.project(r.project_id)})` : ""}`;
  const changeOf = new Map(changes.map((c) => [c.id as string, c]));
  for (const l of timeline) {
    const ch = l.change_id ? changeOf.get(l.change_id) : undefined;
    // An approved change: what it did, and who proposed and approved it.
    const values = ch ? valuesText(ch as never, names) : "";
    const made = !ch?.decided_by ? "" : ch.proposed_by && ch.proposed_by !== ch.decided_by ? ` Change proposed by ${who(ch.proposed_by)}, approved by ${who(ch.decided_by)}.` : ` Changed by ${who(ch.decided_by)}.`;
    const actor = !ch && l.kind !== "meeting" && l.actor_id ? ` (${who(l.actor_id)})` : "";
    add("timeline", l.id, { clientId: l.client_id, projectId: l.project_id }, `${names.client(l.client_id)} timeline`,
      `${happenedDay(l.at)}, ${place(l)}: ${l.text}${actor}${values ? `. ${values}.` : ""}${made}`);
  }
  for (const t of topics) {
    add("topic", t.id, { clientId: t.client_id, projectId: t.project_id, meetingId: t.meeting_id }, `Meeting about ${names.client(t.client_id)}`,
      `Meeting on ${happenedDay(t.ended_at)} about ${names.client(t.client_id)}: ${t.summary}`);
  }
  // Changes that did not (or not yet) happen. Approved ones are on the timeline above.
  for (const c of changes) {
    if (c.status === "approved") continue;
    const from = c.source === "meeting" ? "in a meeting" : c.source === "ai" ? `by ${who(c.proposed_by)} through Ada` : `by ${who(c.proposed_by)}`;
    const proposed = `proposed ${from} on ${happenedDay(c.created_at)}`;
    const name = changedRecordName({ target: c.target, fields: c.fields ?? {}, before: c.before });
    const values = valuesText(c as never, names);
    const what = `${place(c)}: ${c.summary}. For the ${c.target}${name ? ` "${name}"` : ""}${values ? `, ${values}` : ""}.`;
    const state =
      c.status === "pending"
        ? { title: "Change waiting for approval", body: `Waiting for approval, ${proposed}. ${what} It has not been applied: ${c.kind === "important" ? "the Lead or an admin" : "someone on the team"} must approve it first.` }
        : c.status === "rejected"
          ? { title: "Rejected change", body: `Rejected by ${who(c.decided_by)} on ${happenedDay(c.decided_at)}, ${proposed}. ${what} It was never applied.` }
          : { title: "Change that was not applied", body: `Not applied because the record had changed in the meantime, ${proposed}. ${what}` };
    add("change", c.id, { clientId: c.client_id, projectId: c.project_id }, state.title, state.body);
  }
  for (const l of brain) add("brain", l.id, { clientId: l.client_id, projectId: l.project_id }, `Brain: ${l.title}`, l.text.replace(/\[\[([^[\]]+)\]\]/g, "$1"));
  return docs;
}

const sha = (text: string) => createHash("sha1").update(text).digest("hex");
const hashOf = (d: Doc) => sha(`${d.title}\n${d.body}\n${d.clientId}|${d.projectId}|${d.meetingId}`);
const keyOf = (d: Doc) => `${d.kind}:${d.refId}:${d.part}`;

/** Raise it when the texts above are worded differently. */
const FORMAT = 3;
/** After the embedding provider fails, keyword search goes on alone for this long before trying again. */
const EMBED_RETRY_MS = 60_000;
let embedRetryAt = 0;

/** Bring an office's search_docs in step with its records; returns how many texts changed. */
export const syncIndex = oneAtATime(async (sql: postgres.Sql, embedder: Embedder, office: string): Promise<number> => {
  const v = await versions(sql, office);
  const base = `records ${v.records}, brain ${v.brain}, ${officeZone()}, ${embedder.model}, format ${FORMAT}`;
  const mark = await markOf(sql, office, "index");
  if (mark === base || (mark === `${base}, no vectors` && Date.now() < embedRetryAt)) return 0;

  const have = new Map((await sql`select kind, ref_id, part, hash, embed_model from public.search_docs where office_id = ${office}`).map((r) => [`${r.kind}:${r.ref_id}:${r.part}`, r]));
  const docs = (await buildDocs(sql, office)).map((d) => ({ ...d, hash: hashOf(d) }));
  const kept = new Set<string>();

  // Documents are long and do not change once read: their text is fetched only when needed.
  const partsOf = new Map<string, string[]>();
  for (const [key, r] of have) if (r.kind === "document") partsOf.set(r.ref_id, [...(partsOf.get(r.ref_id) ?? []), key]);
  for (const f of await sql`select id, client_id, name, md5(text) as digest from public.documents where office_id = ${office}`) {
    const hash = sha(`${f.name}|${f.client_id}|${f.digest}`);
    const parts = partsOf.get(f.id) ?? [];
    if (parts.length && parts.every((key) => have.get(key)!.hash === hash && have.get(key)!.embed_model === embedder.model)) {
      for (const key of parts) kept.add(key);
      continue;
    }
    const [{ text }] = await sql`select text from public.documents where id = ${f.id}`;
    chunks(String(text), 700, Infinity).forEach((body, part) =>
      docs.push({ kind: "document", refId: f.id, part, clientId: f.client_id, projectId: null, meetingId: null, title: `Document: ${f.name}`, body, hash }));
  }

  for (const d of docs) kept.add(keyOf(d));
  const stale = docs.filter((d) => {
    const row = have.get(keyOf(d));
    return !row || row.hash !== d.hash || row.embed_model !== embedder.model;
  });
  let vectors: (number[] | null)[] = stale.map(() => null);
  let missing = false;
  if (stale.length) {
    try {
      vectors = await embedder.embed(stale.map((d) => `${d.title}. ${d.body}`), "passage");
    } catch {
      missing = true;
      embedRetryAt = Date.now() + EMBED_RETRY_MS;
      console.warn(`[ask] embeddings unavailable (${embedder.model}); keyword search only for ${stale.length} texts`);
    }
  }
  const gone = [...have.entries()].filter(([key]) => !kept.has(key)).map(([, r]) => ({ kind: r.kind as string, ref_id: r.ref_id as string, part: r.part as number }));
  const rows = stale.map((d, i) => {
    const vector = vectors[i];
    return {
      kind: d.kind, ref_id: d.refId, part: d.part, client_id: d.clientId, project_id: d.projectId, meeting_id: d.meetingId,
      title: d.title, body: d.body, hash: d.hash, embedding: vector ? vectorLiteral(vector) : null, embed_model: vector ? embedder.model : null,
    };
  });
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(720261, hashtext(${office}))`;
    for (const batch of batches(rows, 100)) {
      await tx`
        insert into public.search_docs (office_id, kind, ref_id, part, client_id, project_id, meeting_id, title, body, hash, embedding, embed_model, updated_at)
        select ${office}, kind, ref_id, part, client_id, project_id, meeting_id, title, body, hash, embedding::extensions.vector, embed_model, now()
        from jsonb_to_recordset(${tx.json(batch)}) as r(kind text, ref_id uuid, part int, client_id uuid, project_id uuid, meeting_id uuid,
          title text, body text, hash text, embedding text, embed_model text)
        on conflict (kind, ref_id, part) do update set client_id = excluded.client_id, project_id = excluded.project_id, meeting_id = excluded.meeting_id,
          title = excluded.title, body = excluded.body, hash = excluded.hash, embedding = excluded.embedding, embed_model = excluded.embed_model, updated_at = now()`;
    }
    for (const batch of batches(gone, 1000)) {
      await tx`delete from public.search_docs d using jsonb_to_recordset(${tx.json(batch)}) as r(kind text, ref_id uuid, part int)
        where d.kind = r.kind and d.ref_id = r.ref_id and d.part = r.part`;
    }
    await setMark(tx, office, "index", missing ? `${base}, no vectors` : base);
  });
  return stale.length + gone.length;
}, (_sql, _embedder, office) => office);
