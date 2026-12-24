import type postgres from "postgres";
import { chunks } from "../documents/extract.js";

/**
 * The brain writer (M7): the AI's side of the company brain. From the records it writes linked
 * pages (clients, projects, people, decisions, meeting topics), one line per fact with its source.
 * It updates only its own lines: a line a person edited (author 'person') is never changed again,
 * and lines people added are never touched. Links are [[Page title]]; the database keeps them.
 */
export type PageKind = "client" | "project" | "person" | "decision" | "topic" | "document";
type Line = { aiKey: string; text: string; sourceKind: "record" | "timeline" | "meeting" | "change" | "chat" | "document"; sourceId: string | null; clientId: string | null };
type Page = { key: string; kind: PageKind; title: string; clientId: string | null; projectId: string | null; lines: Line[] };

const day = (d: unknown) => {
  const date = d instanceof Date ? d : new Date(String(d));
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};
const time = (d: unknown) => new Date(String(d instanceof Date ? d.toISOString() : d)).toISOString().slice(11, 16);
const human = (s: string) => s.replace(/_/g, " ");
const link = (title: string | undefined | null) => (title ? `[[${title}]]` : "someone");

export async function desiredPages(sql: postgres.Sql): Promise<Page[]> {
  const [clients, projects, people, teams, projectTeams, milestones, tasks, promises, timeline, topics, decisions, notes, documents] = await Promise.all([
    sql`select id, name, status, contact_name, contact_role from public.clients order by name`,
    sql`select id, client_id, name from public.projects order by name`,
    sql`select id, name, role, is_owner from public.people where role <> 'guest' order by name`,
    sql`select client_id, person_id, is_lead from public.client_team`,
    sql`select project_id, person_id from public.project_team`,
    sql`select id, project_id, name, due_date, status from public.milestones order by due_date nulls last`,
    sql`select id, project_id, title, status, due_date, owner_id from public.tasks order by created_at`,
    sql`select id, client_id, text, status, due_date from public.promises order by created_at`,
    sql`select id, client_id, text, at, actor_id, kind from public.timeline order by at`,
    sql`select t.id, t.client_id, t.meeting_id, t.summary, m.ended_at, m.attendees from public.meeting_topics t join public.meetings m on m.id = t.meeting_id where t.client_id is not null order by m.ended_at`,
    sql`select id, client_id, summary, decided_at, decided_by, proposed_by, meeting_id from public.changes where status = 'approved' and kind = 'important' order by decided_at`,
    sql`select id, zone_id, client_id, author_id, text, at from public.room_notes order by at`,
    sql`select id, client_id, name, uploaded_by, created_at, text from public.documents order by created_at`,
  ]);
  // Two uploads may share a name: number the later ones, so each has its own page to link to.
  const docTitle = new Map<string, string>();
  const docTaken = new Set<string>();
  for (const d of documents) {
    const base = String(d.name).slice(0, 110);
    let title = base;
    for (let n = 2; docTaken.has(title.toLowerCase()); n += 1) title = `${base} (${n})`;
    docTaken.add(title.toLowerCase());
    docTitle.set(d.id, title);
  }
  const clientName = new Map(clients.map((c) => [c.id as string, c.name as string]));
  const personName = new Map(people.map((p) => [p.id as string, p.name as string]));
  const projectOf = new Map(projects.map((p) => [p.id as string, p]));
  const pages: Page[] = [];
  const topicTitle = new Map<string, string>();
  for (const t of topics) topicTitle.set(t.meeting_id + t.client_id, `Meeting ${day(t.ended_at)} ${time(t.ended_at)} · ${clientName.get(t.client_id)}`);

  for (const c of clients) {
    const lines: Line[] = [];
    const add = (aiKey: string, text: string, sourceKind: Line["sourceKind"] = "record", sourceId: string | null = c.id) => lines.push({ aiKey, text, sourceKind, sourceId, clientId: c.id });
    add("status", `Status: ${human(c.status)}.${c.contact_name ? ` Contact: ${c.contact_name}${c.contact_role ? `, ${c.contact_role}` : ""}.` : ""}`);
    const own = projects.filter((p) => p.client_id === c.id);
    if (own.length) add("projects", `Projects: ${own.map((p) => link(p.name)).join(", ")}.`);
    const team = teams.filter((t) => t.client_id === c.id);
    const lead = team.find((t) => t.is_lead);
    if (team.length) add("team", `${lead ? `Lead: ${link(personName.get(lead.person_id))}. ` : ""}Team: ${team.filter((t) => !t.is_lead).map((t) => link(personName.get(t.person_id))).join(", ") || "only the Lead"}.`);
    for (const p of promises.filter((p) => p.client_id === c.id)) add(`promise:${p.id}`, `Promised: ${p.text} (${human(p.status)}${p.due_date ? `, due ${day(p.due_date)}` : ""}).`, "record", p.id);
    for (const l of timeline.filter((l) => l.client_id === c.id)) {
      add(`timeline:${l.id}`, `${day(l.at)}: ${l.text}${l.actor_id && personName.get(l.actor_id) ? ` (${link(personName.get(l.actor_id))})` : ""}`, "timeline", l.id);
    }
    for (const t of topics.filter((t) => t.client_id === c.id)) add(`topic:${t.id}`, `Discussed in ${link(topicTitle.get(t.meeting_id + t.client_id))}.`, "meeting", t.meeting_id);
    for (const n of notes.filter((n) => n.client_id === c.id)) add(`note:${n.id}`, `${day(n.at)}, room chat, ${link(personName.get(n.author_id))}: ${n.text}`, "chat", n.id);
    for (const d of documents.filter((d) => d.client_id === c.id)) add(`doc:${d.id}`, `Document: ${link(docTitle.get(d.id))} (${day(d.created_at)}).`, "document", d.id);
    pages.push({ key: `client:${c.id}`, kind: "client", title: c.name, clientId: c.id, projectId: null, lines });
  }

  for (const p of projects) {
    const lines: Line[] = [{ aiKey: "client", text: `A project for ${link(clientName.get(p.client_id))}.`, sourceKind: "record", sourceId: p.id, clientId: p.client_id }];
    for (const m of milestones.filter((m) => m.project_id === p.id)) {
      lines.push({ aiKey: `milestone:${m.id}`, text: `Milestone ${m.name}: ${m.due_date ? day(m.due_date) : "no date"}, ${human(m.status)}.`, sourceKind: "record", sourceId: m.id, clientId: p.client_id });
    }
    for (const t of tasks.filter((t) => t.project_id === p.id)) {
      lines.push({ aiKey: `task:${t.id}`, text: `Task ${t.title}: ${human(t.status)}${t.owner_id && personName.get(t.owner_id) ? `, ${link(personName.get(t.owner_id))}` : ""}${t.due_date ? `, due ${day(t.due_date)}` : ""}.`, sourceKind: "record", sourceId: t.id, clientId: p.client_id });
    }
    pages.push({ key: `project:${p.id}`, kind: "project", title: p.name, clientId: p.client_id, projectId: p.id, lines });
  }

  for (const person of people) {
    const lines: Line[] = [{ aiKey: "role", text: `${person.is_owner ? "Owner and admin" : person.role === "admin" ? "Admin" : "Member"} of the office.`, sourceKind: "record", sourceId: person.id, clientId: null }];
    for (const t of teams.filter((t) => t.person_id === person.id)) {
      lines.push({ aiKey: `team:${t.client_id}`, text: `${t.is_lead ? "Lead of" : "On the team of"} ${link(clientName.get(t.client_id))}.`, sourceKind: "record", sourceId: t.client_id, clientId: t.client_id });
    }
    for (const pt of projectTeams.filter((t) => t.person_id === person.id)) {
      const p = projectOf.get(pt.project_id);
      if (p) lines.push({ aiKey: `project:${p.id}`, text: `Works on ${link(p.name)}.`, sourceKind: "record", sourceId: p.id, clientId: p.client_id });
    }
    for (const t of tasks.filter((t) => t.owner_id === person.id && t.status !== "done")) {
      const p = projectOf.get(t.project_id);
      if (p) lines.push({ aiKey: `task:${t.id}`, text: `Owns ${t.title} on ${link(p.name)} (${human(t.status)}).`, sourceKind: "record", sourceId: t.id, clientId: p.client_id });
    }
    pages.push({ key: `person:${person.id}`, kind: "person", title: person.name, clientId: null, projectId: null, lines });
  }

  for (const t of topics) {
    const title = topicTitle.get(t.meeting_id + t.client_id)!;
    const who = ((t.attendees as string[]) ?? []).map((id) => personName.get(id)).filter(Boolean).map(link);
    pages.push({ key: `topic:${t.id}`, kind: "topic", title, clientId: t.client_id, projectId: null, lines: [
      { aiKey: "about", text: `A business meeting about ${link(clientName.get(t.client_id))}${who.length ? ` with ${who.join(", ")}` : ""}.`, sourceKind: "meeting", sourceId: t.meeting_id, clientId: t.client_id },
      { aiKey: "summary", text: t.summary, sourceKind: "meeting", sourceId: t.meeting_id, clientId: t.client_id },
    ] });
  }

  for (const d of decisions) {
    const fromMeeting = d.meeting_id ? topics.find((t) => t.meeting_id === d.meeting_id && t.client_id === d.client_id) : null;
    pages.push({ key: `decision:${d.id}`, kind: "decision", title: `Decision: ${d.summary}`.slice(0, 120), clientId: d.client_id, projectId: null, lines: [
      { aiKey: "what", text: `${d.summary}, for ${link(clientName.get(d.client_id))}.`, sourceKind: "change", sourceId: d.id, clientId: d.client_id },
      { aiKey: "who", text: `Proposed by ${link(personName.get(d.proposed_by))}${fromMeeting ? ` in ${link(topicTitle.get(fromMeeting.meeting_id + fromMeeting.client_id))}` : ""}; approved by ${link(personName.get(d.decided_by))} on ${day(d.decided_at)}.`, sourceKind: "change", sourceId: d.id, clientId: d.client_id },
    ] });
  }

  // Uploaded documents (M8): a page each, its text in paragraph lines, sourced to the document.
  for (const d of documents) {
    const lines: Line[] = [{ aiKey: "about", text: `Uploaded by ${link(personName.get(d.uploaded_by))} on ${day(d.created_at)}${d.client_id ? `, for ${link(clientName.get(d.client_id))}` : ""}.`, sourceKind: "document", sourceId: d.id, clientId: d.client_id }];
    chunks(String(d.text)).forEach((text, i) => lines.push({ aiKey: `chunk:${i}`, text, sourceKind: "document", sourceId: d.id, clientId: d.client_id }));
    pages.push({ key: `document:${d.id}`, kind: "document", title: docTitle.get(d.id)!, clientId: d.client_id, projectId: null, lines });
  }

  // Titles are link targets: keep them unique (a later page with a taken title gets its kind added).
  const seen = new Set<string>();
  for (const p of pages) {
    let title = p.title;
    if (seen.has(title.toLowerCase())) title = `${p.title} (${p.kind})`;
    for (let n = 2; seen.has(title.toLowerCase()); n += 1) title = `${p.title} (${p.kind} ${n})`;
    seen.add(title.toLowerCase());
    p.title = title;
  }
  return pages;
}

let running: Promise<void> | null = null;

/** Bring the brain in step with the records. One run at a time. */
export function syncBrain(sql: postgres.Sql): Promise<void> {
  running ??= write(sql).finally(() => { running = null; });
  return running;
}

async function write(sql: postgres.Sql): Promise<void> {
  const pages = await desiredPages(sql);
  await sql.begin(async (tx) => {
    const existing = new Map((await tx`select id, key, title from public.brain_pages`).map((p) => [p.key as string, p]));
    const keep = new Set(pages.map((p) => p.key));
    for (const [key, p] of existing) if (!keep.has(key)) await tx`delete from public.brain_pages where id = ${p.id}`;
    // Free titles first, so two pages can swap titles without breaking the unique index.
    for (const p of pages) {
      const row = existing.get(p.key);
      if (row && row.title !== p.title) await tx`update public.brain_pages set title = ${`~${row.id}`} where id = ${row.id}`;
    }
    const touched: string[] = [];
    for (const page of pages) {
      const [row] = await tx`
        insert into public.brain_pages (key, kind, title, client_id, project_id)
        values (${page.key}, ${page.kind}, ${page.title}, ${page.clientId}, ${page.projectId})
        on conflict (key) do update set title = excluded.title, client_id = excluded.client_id, project_id = excluded.project_id
        returning id`;
      const pageId = row.id as string;
      const lines = new Map((await tx`select id, ai_key, author, text, position from public.brain_lines where page_id = ${pageId}`).map((l) => [l.ai_key as string | null, l]));
      let changed = false;
      for (const [i, line] of page.lines.entries()) {
        const have = lines.get(line.aiKey);
        if (!have) {
          await tx`insert into public.brain_lines (page_id, position, text, source_kind, source_id, client_id, ai_key)
                   values (${pageId}, ${i}, ${line.text}, ${line.sourceKind}, ${line.sourceId}, ${line.clientId}, ${line.aiKey})`;
          changed = true;
        } else if (have.author === "ai" && (have.text !== line.text || have.position !== i)) {
          await tx`update public.brain_lines set text = ${line.text}, position = ${i}, client_id = ${line.clientId} where id = ${have.id}`;
          changed = true;
        }
      }
      const wanted = new Set(page.lines.map((l) => l.aiKey));
      for (const l of lines.values()) {
        if (l.ai_key && l.author === "ai" && !wanted.has(l.ai_key)) {
          await tx`delete from public.brain_lines where id = ${l.id}`;
          changed = true;
        }
      }
      if (changed) await tx`update public.brain_pages set updated_at = now() where id = ${pageId}`;
      touched.push(pageId);
    }
    for (const id of touched) await tx`select public.refresh_links(${id})`;
  });
}
