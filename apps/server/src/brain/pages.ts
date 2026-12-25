import type postgres from "postgres";
import { dueDay, happenedDay, happenedTime } from "../clock.js";
import { chunks } from "../documents/extract.js";
import { clip, groupBy } from "../sync.js";

/**
 * What the brain should say (M7), worked out from the records: linked pages for clients,
 * projects, people, decisions, meetings and documents, one line per fact with its source.
 * Every line knows its client and project, so nobody reads a line about a project they may not
 * see: a private project's name appears only on lines that carry that project.
 */
export type PageKind = "client" | "project" | "person" | "decision" | "topic" | "document";
export type Line = {
  /** The writer's own key for the line on its page, stable while the fact exists. */
  aiKey: string;
  text: string;
  sourceKind: "record" | "timeline" | "meeting" | "change" | "chat" | "document";
  sourceId: string | null;
  clientId: string | null;
  projectId: string | null;
};
export type Page = { key: string; kind: PageKind; title: string; clientId: string | null; projectId: string | null; lines: Line[] };

/** The database's limits. */
const LINE_MAX = 600;
const TITLE_MAX = 120;
/** A page shows this much of the past; older events stay on the timeline and in search. */
const RECENT = 40;
/** How much of a document its page shows; search reads all of it. */
const DOCUMENT_SHOWN = 20_000;

const human = (s: string) => s.replace(/_/g, " ");
type Row = postgres.Row;

export async function desiredPages(sql: postgres.Sql, office: string): Promise<Page[]> {
  const ours = sql`select id from public.clients where office_id = ${office}`;
  const ourProjects = sql`select id from public.projects where client_id in (${ours})`;
  const [clients, projects, people, teams, projectTeams, milestones, tasks, promises, timeline, topics, decisions, notes, documents] = await Promise.all([
    sql`select id, name, status, contact_name, contact_role from public.clients where office_id = ${office} order by name`,
    sql`select id, client_id, name, is_private from public.projects where client_id in (${ours}) order by name`,
    sql`select id, name, role, is_owner from public.people where office_id = ${office} and role <> 'guest' order by name`,
    sql`select client_id, person_id, is_lead from public.client_team where client_id in (${ours})`,
    sql`select project_id, person_id from public.project_team where project_id in (${ourProjects})`,
    sql`select id, project_id, name, due_date, status from public.milestones where project_id in (${ourProjects}) order by due_date nulls last, name`,
    sql`select id, project_id, title, status, due_date, owner_id from public.tasks where project_id in (${ourProjects}) order by created_at, title`,
    sql`select id, client_id, text, status, due_date from public.promises where client_id in (${ours}) order by created_at, text`,
    sql`select id, client_id, project_id, text, at, actor_id from (
          select *, row_number() over (partition by client_id order by at desc) as n from public.timeline where client_id in (${ours})) t where n <= ${RECENT} order by at`,
    sql`select t.id, t.client_id, t.project_id, t.meeting_id, t.summary, m.ended_at, m.attendees
        from public.meeting_topics t join public.meetings m on m.id = t.meeting_id where m.office_id = ${office} and t.client_id is not null order by m.ended_at, t.created_at`,
    sql`select id, client_id, project_id, summary, decided_at, decided_by, proposed_by, meeting_id from public.changes where client_id in (${ours}) and status = 'approved' and kind = 'important' order by decided_at`,
    sql`select id, client_id, project_id, author_id, text, at from (
          select *, row_number() over (partition by client_id order by at desc) as n from public.room_notes where client_id in (${ours})) t where n <= ${RECENT} order by at`,
    sql`select id, client_id, name, uploaded_by, created_at, chars, left(text, ${DOCUMENT_SHOWN}) as text from public.documents where office_id = ${office} order by created_at, name`,
  ]);

  // Titles first: they are what [[links]] point at, so each page has one of its own.
  const titles = titler();
  for (const c of clients) titles.give(`client:${c.id}`, c.name, "client");
  const clientName = new Map(clients.map((c) => [c.id as string, c.name as string]));
  // Many clients have a "Website relaunch": then each says whose it is, whichever came first.
  const sameName = groupBy(projects, (p) => String(p.name).toLowerCase());
  for (const p of projects) titles.give(`project:${p.id}`, sameName.get(String(p.name).toLowerCase())!.length > 1 ? `${p.name} (${clientName.get(p.client_id)})` : p.name, "project");
  for (const p of people) titles.give(`person:${p.id}`, p.name, "person");
  for (const t of topics) titles.give(`topic:${t.id}`, `Meeting ${happenedDay(t.ended_at)} ${happenedTime(t.ended_at)} · ${clientName.get(t.client_id)}`, "topic");
  for (const d of decisions) titles.give(`decision:${d.id}`, `Decision: ${d.summary}`, "decision");
  for (const d of documents) titles.give(`document:${d.id}`, d.name, "document");
  const link = titles.link;

  const projectOf = new Map(projects.map((p) => [p.id as string, p]));
  const projectsBy = groupBy(projects, (p) => p.client_id);
  const teamOf = groupBy(teams, (t) => t.client_id);
  const promisesOf = groupBy(promises, (p) => p.client_id);
  const timelineOf = groupBy(timeline, (l) => l.client_id);
  const topicsOf = groupBy(topics, (t) => t.client_id);
  const notesOf = groupBy(notes, (n) => n.client_id);
  const documentsOf = groupBy(documents, (d) => d.client_id);
  const milestonesOf = groupBy(milestones, (m) => m.project_id);
  const tasksOf = groupBy(tasks, (t) => t.project_id);
  const openAndRecent = (rows: Row[] | undefined, open: (r: Row) => boolean) => {
    const done = (rows ?? []).filter((r) => !open(r)).slice(-RECENT);
    return (rows ?? []).filter((r) => open(r) || done.includes(r));
  };

  const pages: Page[] = [];
  const page = (kind: PageKind, id: string, clientId: string | null, projectId: string | null) => {
    const lines: Line[] = [];
    pages.push({ key: `${kind}:${id}`, kind, title: titles.of(`${kind}:${id}`), clientId, projectId, lines });
    /** `at` is the project a line is about, when it is narrower than the page. */
    return (aiKey: string, text: string, sourceKind: Line["sourceKind"], sourceId: string | null, at: { clientId?: string | null; projectId?: string | null } = {}) =>
      lines.push({ aiKey, text: clip(text, LINE_MAX), sourceKind, sourceId, clientId: at.clientId === undefined ? clientId : at.clientId, projectId: at.projectId === undefined ? projectId : at.projectId });
  };

  for (const c of clients) {
    const add = page("client", c.id, c.id, null);
    add("status", `Status: ${human(c.status)}.${c.contact_name ? ` Contact: ${c.contact_name}${c.contact_role ? `, ${c.contact_role}` : ""}.` : ""}`, "record", c.id);
    const own = projectsBy.get(c.id) ?? [];
    const open = own.filter((p) => !p.is_private);
    if (open.length) add("projects", `Projects: ${open.map((p) => link(`project:${p.id}`)).join(", ")}.`, "record", c.id);
    for (const p of own.filter((p) => p.is_private)) add(`private:${p.id}`, `Private project: ${link(`project:${p.id}`)}.`, "record", p.id, { projectId: p.id });
    const team = teamOf.get(c.id) ?? [];
    const lead = team.find((t) => t.is_lead);
    if (team.length) {
      const rest = team.filter((t) => !t.is_lead).map((t) => link(`person:${t.person_id}`));
      add("team", `${lead ? `Lead: ${link(`person:${lead.person_id}`)}. ` : ""}Team: ${rest.join(", ") || "only the Lead"}.`, "record", c.id);
    }
    for (const p of openAndRecent(promisesOf.get(c.id), (p) => p.status === "open")) {
      add(`promise:${p.id}`, `Promised: ${p.text} (${human(p.status)}${p.due_date ? `, due ${dueDay(p.due_date)}` : ""}).`, "record", p.id);
    }
    for (const l of timelineOf.get(c.id) ?? []) {
      const actor = titles.has(`person:${l.actor_id}`) ? ` (${link(`person:${l.actor_id}`)})` : "";
      add(`timeline:${l.id}`, `${happenedDay(l.at)}: ${l.text}${actor}`, "timeline", l.id, { projectId: l.project_id });
    }
    for (const t of (topicsOf.get(c.id) ?? []).slice(-RECENT)) add(`topic:${t.id}`, `Discussed in ${link(`topic:${t.id}`)}.`, "meeting", t.meeting_id, { projectId: t.project_id });
    for (const n of notesOf.get(c.id) ?? []) add(`note:${n.id}`, `${happenedDay(n.at)}, room chat, ${link(`person:${n.author_id}`)}: ${n.text}`, "chat", n.id, { projectId: n.project_id });
    for (const d of documentsOf.get(c.id) ?? []) add(`doc:${d.id}`, `Document: ${link(`document:${d.id}`)} (${happenedDay(d.created_at)}).`, "document", d.id);
  }

  for (const p of projects) {
    const add = page("project", p.id, p.client_id, p.id);
    add("client", `A project for ${link(`client:${p.client_id}`)}.`, "record", p.id);
    for (const m of openAndRecent(milestonesOf.get(p.id), (m) => m.status === "upcoming")) {
      add(`milestone:${m.id}`, `Milestone ${m.name}: ${dueDay(m.due_date) ?? "no date"}, ${human(m.status)}.`, "record", m.id);
    }
    for (const t of openAndRecent(tasksOf.get(p.id), (t) => t.status !== "done")) {
      add(`task:${t.id}`, `Task ${t.title}: ${human(t.status)}${titles.has(`person:${t.owner_id}`) ? `, ${link(`person:${t.owner_id}`)}` : ""}${t.due_date ? `, due ${dueDay(t.due_date)}` : ""}.`, "record", t.id);
    }
  }

  const tasksBy = groupBy(tasks.filter((t) => t.status !== "done"), (t) => t.owner_id);
  const teamsBy = groupBy(teams, (t) => t.person_id);
  const projectTeamsBy = groupBy(projectTeams, (t) => t.person_id);
  for (const person of people) {
    const add = page("person", person.id, null, null);
    add("role", `${person.is_owner ? "Owner and admin" : person.role === "admin" ? "Admin" : "Member"} of the office.`, "record", person.id);
    for (const t of teamsBy.get(person.id) ?? []) {
      add(`team:${t.client_id}`, `${t.is_lead ? "Lead of" : "On the team of"} ${link(`client:${t.client_id}`)}.`, "record", t.client_id, { clientId: t.client_id });
    }
    const on = (id: string) => ({ clientId: projectOf.get(id)?.client_id ?? null, projectId: id });
    for (const t of projectTeamsBy.get(person.id) ?? []) add(`project:${t.project_id}`, `Works on ${link(`project:${t.project_id}`)}.`, "record", t.project_id, on(t.project_id));
    for (const t of tasksBy.get(person.id) ?? []) add(`task:${t.id}`, `Owns ${t.title} on ${link(`project:${t.project_id}`)} (${human(t.status)}).`, "record", t.id, on(t.project_id));
  }

  for (const t of topics) {
    const add = page("topic", t.id, t.client_id, t.project_id);
    const who = ((t.attendees as string[] | null) ?? []).filter((id) => titles.has(`person:${id}`)).map((id) => link(`person:${id}`));
    add("about", `A business meeting about ${link(`client:${t.client_id}`)}${who.length ? ` with ${who.join(", ")}` : ""}.`, "meeting", t.meeting_id);
    // A long summary becomes several lines rather than a cut one.
    chunks(String(t.summary), LINE_MAX, 8).forEach((text, i) => add(i ? `summary:${i}` : "summary", text, "meeting", t.meeting_id));
  }

  const topicFor = new Map(topics.map((t) => [`${t.meeting_id}:${t.client_id}`, t.id as string]));
  for (const d of decisions) {
    const add = page("decision", d.id, d.client_id, d.project_id);
    const from = d.meeting_id ? topicFor.get(`${d.meeting_id}:${d.client_id}`) : undefined;
    add("what", `${d.summary}, for ${link(`client:${d.client_id}`)}.`, "change", d.id);
    const by = d.proposed_by ? `Proposed by ${link(`person:${d.proposed_by}`)}${from ? ` in ${link(`topic:${from}`)}` : ""}; approved` : from ? `Proposed in ${link(`topic:${from}`)}; approved` : "Approved";
    add("who", `${by} by ${link(`person:${d.decided_by}`)} on ${happenedDay(d.decided_at)}.`, "change", d.id);
  }

  for (const d of documents) {
    const add = page("document", d.id, d.client_id, null);
    add("about", `Uploaded by ${link(`person:${d.uploaded_by}`)} on ${happenedDay(d.created_at)}${d.client_id ? `, for ${link(`client:${d.client_id}`)}` : ""}.`, "document", d.id);
    chunks(String(d.text)).forEach((text, i) => add(`chunk:${i}`, text, "document", d.id));
    if (Number(d.chars) > DOCUMENT_SHOWN) add("rest", "The page shows the start of this document. Asking the office searches all of it.", "document", d.id);
  }
  return pages;
}

/** Page titles: unique whatever the case, short enough, and safe inside [[ ]]. */
function titler() {
  const byKey = new Map<string, string>();
  const taken = new Set<string>();
  return {
    give(key: string, name: string, kind: PageKind): void {
      const base = String(name).replace(/\[/g, "(").replace(/\]/g, ")").replace(/\s+/g, " ").trim() || kind;
      const fit = (suffix: string) => clip(base, TITLE_MAX - suffix.length) + suffix;
      // Two documents may share a name: number them. Anything else says what it is.
      let title = fit("");
      if (taken.has(title.toLowerCase()) && kind !== "document") title = fit(` (${kind})`);
      for (let n = 2; taken.has(title.toLowerCase()); n += 1) title = fit(kind === "document" ? ` (${n})` : ` (${kind} ${n})`);
      taken.add(title.toLowerCase());
      byKey.set(key, title);
    },
    has: (key: string) => byKey.has(key),
    of: (key: string) => byKey.get(key)!,
    /** A link to a page, or "someone" when a person has left. */
    link: (key: string) => (byKey.has(key) ? `[[${byKey.get(key)}]]` : "someone"),
  };
}
