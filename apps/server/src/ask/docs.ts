import { createHash } from "node:crypto";
import type postgres from "postgres";
import type { SourceKind } from "@office/shared";
import { vectorLiteral, type Embedder } from "./embed.js";

/**
 * The search index (M6): one short, plain sentence per record, rebuilt from the records and
 * synced into search_docs. Only changed lines are re-embedded. The server writes it with its
 * own connection; people read it through row-level security that follows each record.
 */
export type Doc = { kind: SourceKind; refId: string; clientId: string | null; projectId: string | null; meetingId: string | null; title: string; body: string };

const day = (d: unknown): string | null => {
  if (!d) return null;
  const date = d instanceof Date ? d : new Date(String(d));
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};
const human = (s: string) => s.replace(/_/g, " ");

export async function buildDocs(sql: postgres.Sql): Promise<Doc[]> {
  const docs: Doc[] = [];
  const clients = await sql`select id, name, status, is_private, contact_name, contact_role, contact_email from public.clients`;
  const clientName = new Map(clients.map((c) => [c.id as string, c.name as string]));
  for (const c of clients) {
    const contact = c.contact_name ? ` Contact: ${c.contact_name}${c.contact_role ? `, ${c.contact_role}` : ""}${c.contact_email ? ` (${c.contact_email})` : ""}.` : " No contact on record.";
    docs.push({ kind: "client", refId: c.id, clientId: c.id, projectId: null, meetingId: null, title: `${c.name} (client)`, body: `${c.name} is a client. Status: ${human(c.status)}.${contact}` });
  }
  const projects = await sql`select id, client_id, name from public.projects`;
  const projectName = new Map(projects.map((p) => [p.id as string, p.name as string]));
  for (const p of projects) {
    docs.push({ kind: "project", refId: p.id, clientId: p.client_id, projectId: p.id, meetingId: null, title: `${p.name} (project)`, body: `${p.name} is a project for ${clientName.get(p.client_id)}.` });
  }
  const project = (id: string) => projects.find((p) => p.id === id);
  for (const m of await sql`select id, project_id, name, due_date, status from public.milestones`) {
    const p = project(m.project_id)!;
    docs.push({ kind: "milestone", refId: m.id, clientId: p.client_id, projectId: p.id, meetingId: null, title: `Milestone: ${m.name}`,
      body: `Milestone "${m.name}" of ${p.name} (${clientName.get(p.client_id)}): ${m.due_date ? `due ${day(m.due_date)}` : "no date"}, ${human(m.status)}.` });
  }
  for (const t of await sql`select t.id, t.project_id, t.title, t.status, t.due_date, t.note, pe.name as owner from public.tasks t left join public.people pe on pe.id = t.owner_id`) {
    const p = project(t.project_id)!;
    docs.push({ kind: "task", refId: t.id, clientId: p.client_id, projectId: p.id, meetingId: null, title: `Task: ${t.title}`,
      body: `Task "${t.title}" on ${p.name} (${clientName.get(p.client_id)}): ${human(t.status)}${t.owner ? `, owner ${t.owner}` : ""}${t.due_date ? `, due ${day(t.due_date)}` : ""}.${t.note ? ` Note: ${t.note}` : ""}` });
  }
  for (const pr of await sql`select id, client_id, text, status, due_date from public.promises`) {
    docs.push({ kind: "promise", refId: pr.id, clientId: pr.client_id, projectId: null, meetingId: null, title: `Promise to ${clientName.get(pr.client_id)}`,
      body: `We promised ${clientName.get(pr.client_id)}: ${pr.text} (${human(pr.status)}${pr.due_date ? `, due ${day(pr.due_date)}` : ""}).` });
  }
  for (const l of await sql`select id, client_id, project_id, text, at, meeting_id from public.timeline`) {
    docs.push({ kind: "timeline", refId: l.id, clientId: l.client_id, projectId: null, meetingId: null, title: `${clientName.get(l.client_id)} timeline`,
      body: `${day(l.at)}, ${clientName.get(l.client_id)}${l.project_id && projectName.get(l.project_id) ? ` (${projectName.get(l.project_id)})` : ""}: ${l.text}` });
  }
  for (const t of await sql`select t.id, t.client_id, t.meeting_id, t.title, t.summary, m.ended_at from public.meeting_topics t join public.meetings m on m.id = t.meeting_id where t.client_id is not null`) {
    docs.push({ kind: "topic", refId: t.id, clientId: t.client_id, projectId: null, meetingId: t.meeting_id, title: `Meeting about ${clientName.get(t.client_id)}`,
      body: `Meeting on ${day(t.ended_at)} about ${clientName.get(t.client_id)}: ${t.summary}` });
  }
  // The brain (M7): what people wrote there and noted room chat. AI lines mirror the records above.
  for (const l of await sql`select l.id, l.text, l.client_id, p.title from public.brain_lines l join public.brain_pages p on p.id = l.page_id where l.author = 'person' or l.source_kind in ('chat', 'document')`) {
    docs.push({ kind: "brain", refId: l.id, clientId: l.client_id, projectId: null, meetingId: null, title: `Brain: ${l.title}`, body: l.text.replace(/\[\[([^[\]]+)\]\]/g, "$1") });
  }
  return docs;
}

const hashOf = (d: Doc) => createHash("sha1").update(`${d.title}\n${d.body}\n${d.clientId}|${d.projectId}|${d.meetingId}`).digest("hex");

let running: Promise<number> | null = null;

/** Bring search_docs in step with the records; returns how many lines changed. One at a time. */
export function syncIndex(sql: postgres.Sql, embedder: Embedder): Promise<number> {
  running ??= sync(sql, embedder).finally(() => { running = null; });
  return running;
}

async function sync(sql: postgres.Sql, embedder: Embedder): Promise<number> {
  const docs = await buildDocs(sql);
  const have = new Map((await sql`select kind, ref_id, hash, embed_model from public.search_docs`).map((r) => [`${r.kind}:${r.ref_id}`, r]));
  const stale = docs.filter((d) => {
    const row = have.get(`${d.kind}:${d.refId}`);
    return !row || row.hash !== hashOf(d) || row.embed_model !== embedder.model;
  });
  let vectors: (number[] | null)[] = stale.map(() => null);
  if (stale.length) {
    try {
      vectors = await embedder.embed(stale.map((d) => `${d.title}. ${d.body}`), "passage");
    } catch {
      console.warn(`[ask] embeddings unavailable (${embedder.model}); keyword search only for ${stale.length} lines`);
    }
  }
  const keep = new Set(docs.map((d) => `${d.kind}:${d.refId}`));
  const gone = [...have.keys()].filter((k) => !keep.has(k));
  await sql.begin(async (tx) => {
    for (const [i, d] of stale.entries()) {
      const v = vectors[i];
      await tx`
        insert into public.search_docs (kind, ref_id, client_id, project_id, meeting_id, title, body, hash, embedding, embed_model, updated_at)
        values (${d.kind}, ${d.refId}, ${d.clientId}, ${d.projectId}, ${d.meetingId}, ${d.title}, ${d.body}, ${hashOf(d)},
                ${v ? vectorLiteral(v) : null}::extensions.vector, ${v ? embedder.model : null}, now())
        on conflict (kind, ref_id) do update set client_id = excluded.client_id, project_id = excluded.project_id, meeting_id = excluded.meeting_id,
          title = excluded.title, body = excluded.body, hash = excluded.hash, embedding = excluded.embedding, embed_model = excluded.embed_model, updated_at = now()`;
    }
    for (const key of gone) {
      const [kind, refId] = key.split(":");
      await tx`delete from public.search_docs where kind = ${kind} and ref_id = ${refId}`;
    }
  });
  return stale.length + gone.length;
}
