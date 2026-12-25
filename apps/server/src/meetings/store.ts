import type postgres from "postgres";
import type { CheckedTopic, MeetingContext, TranscriptLine } from "@office/shared";
import { asPerson } from "../access/asPerson.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Which of these are people of this office (development name joins are not). */
async function peopleAmong(sql: postgres.Sql | postgres.TransactionSql, office: string, ids: readonly string[]): Promise<string[]> {
  const uuids = ids.filter((id) => UUID.test(id));
  return uuids.length ? (await sql<{ id: string }[]>`select id from public.people where office_id = ${office} and id in ${sql(uuids)}`).map((r) => r.id) : [];
}

/** Finished records kept in view, so "the redirect broke again" still finds its task. */
const RECENTLY_DONE = 10;
const openAndRecent = <T,>(rows: readonly T[], open: (row: T) => boolean): T[] => {
  const done = rows.filter((r) => !open(r));
  const keep = new Set([...rows.filter(open), ...done.slice(-RECENTLY_DONE)]);
  return rows.filter((r) => keep.has(r));
};

/**
 * The records a meeting may touch: clients and projects at least one of these people may see, as
 * row-level security says, so notes never name a private client nobody in the room works for.
 * With no signed-in person (a development name join) that is the clients open to the team.
 */
export async function loadContext(sql: postgres.Sql, office: string, today: string, personIds: readonly string[], zoneId: string | null = null): Promise<MeetingContext> {
  const people = await peopleAmong(sql, office, personIds);
  const seenClients = new Set<string>();
  const seenProjects = new Set<string>();
  for (const id of people) {
    await asPerson(sql, id, async (tx) => {
      for (const r of await tx`select id from public.clients`) seenClients.add(r.id);
      for (const r of await tx`select id from public.projects`) seenProjects.add(r.id);
    });
  }
  const ours = sql`select id from public.clients where office_id = ${office}`;
  const ourProjects = sql`select id from public.projects where client_id in (${ours})`;
  const clients = (await sql`select id, name, is_private from public.clients where office_id = ${office} and status <> 'closed' order by name`)
    .filter((c) => (people.length ? seenClients.has(c.id) : !c.is_private));
  const projects = (await sql`select id, client_id, name, is_private from public.projects where client_id in (${ours}) order by name`)
    .filter((p) => (people.length ? seenProjects.has(p.id) : !p.is_private));
  const milestones = await sql`select id, project_id, name, status, to_char(due_date, 'YYYY-MM-DD') as due_date from public.milestones where project_id in (${ourProjects}) order by created_at`;
  const tasks = await sql`select id, project_id, title, status from public.tasks where project_id in (${ourProjects}) order by created_at`;
  const promises = await sql`select id, client_id, text, status from public.promises where client_id in (${ours}) order by created_at`;
  const team = await sql`select id, name from public.people where office_id = ${office} and role <> 'guest' order by name`;
  const [room] = await sql`
    select coalesce(r.client_id, p.client_id) as client from public.room_records r left join public.projects p on p.id = r.project_id
    where r.office_id = ${office} and r.zone_id = ${zoneId}`;
  return {
    today,
    roomOf: clients.find((c) => c.id === room?.client)?.id ?? null,
    people: team.map((p) => ({ id: p.id, name: p.name })),
    clients: clients.map((c) => ({
      id: c.id,
      name: c.name,
      projects: projects.filter((p) => p.client_id === c.id).map((p) => ({
        id: p.id,
        name: p.name,
        milestones: openAndRecent(milestones.filter((m) => m.project_id === p.id), (m) => m.status === "upcoming").map((m) => ({ id: m.id, name: m.name, dueDate: m.due_date })),
        tasks: openAndRecent(tasks.filter((t) => t.project_id === p.id), (t) => t.status !== "done").map((t) => ({ id: t.id, title: t.title, status: t.status })),
      })),
      promises: openAndRecent(promises.filter((p) => p.client_id === c.id), (p) => p.status === "open").map((p) => ({ id: p.id, text: p.text, status: p.status })),
    })),
  };
}

export type MeetingToSave = {
  /** The recording's id becomes the meeting's, so trying again never stores it twice. */
  id: string;
  office: string;
  callId: string;
  zoneId: string | null;
  startedAt: number;
  endedAt: number;
  attendees: string[];
  lines: TranscriptLine[];
  summary: string;
  topics: CheckedTopic[];
  extractor: string;
};

/** Store a meeting and drop its draft, in one transaction; returns the clients it touched. */
export async function saveMeeting(sql: postgres.Sql, m: MeetingToSave): Promise<{ id: string; clients: string[]; proposals: number }> {
  return sql.begin(async (tx) => {
    const attendees = await peopleAmong(tx, m.office, m.attendees);
    const [row] = await tx`
      insert into public.meetings (id, office_id, call_id, zone_id, started_at, ended_at, attendees, extractor)
      values (${m.id}, ${m.office}, ${m.callId}, ${m.zoneId}, to_timestamp(${m.startedAt / 1000}), to_timestamp(${m.endedAt / 1000}), ${attendees}::uuid[], ${m.extractor})
      on conflict (id) do nothing returning id`;
    await tx`delete from public.meeting_drafts where id = ${m.id}`;
    if (!row) return already(tx, m.id);
    await tx`insert into public.meeting_summaries (meeting_id, text) values (${m.id}, ${m.summary})`;
    await tx`insert into public.meeting_transcripts (meeting_id, lines) values (${m.id}, ${tx.json(m.lines as never)})`;
    const clients = new Set<string>();
    let proposals = 0;
    for (const topic of m.topics) {
      await tx`
        insert into public.meeting_topics (meeting_id, client_id, project_id, title, summary, lines, proposals)
        values (${m.id}, ${topic.clientId}, ${topic.projectId}, ${topic.title}, ${topic.summary}, ${topic.lines}::int[],
                ${tx.json((topic.clientId ? [] : topic.proposals) as never)})`;
      if (!topic.clientId) continue;
      clients.add(topic.clientId);
      await tx`insert into public.timeline (client_id, project_id, kind, text, meeting_id)
        values (${topic.clientId}, ${topic.projectId}, 'meeting', ${`Meeting: ${topic.summary}`.slice(0, 300)}, ${m.id})`;
      for (const p of topic.proposals) {
        // The database leaves out what the record already says (file_change).
        const filed = await tx`
          insert into public.changes (client_id, target, action, target_id, fields, before, kind, summary, source, meeting_id, quote)
          values (${topic.clientId}, ${p.target}, ${p.action}, ${p.targetId}, ${tx.json(p.fields as never)},
                  ${p.action === "create" ? null : tx`public.row_of(${p.target}, ${p.targetId})`}, ${p.kind}, ${p.summary}, 'meeting', ${m.id}, ${p.quote}) returning id`;
        proposals += filed.length;
      }
    }
    return { id: m.id, clients: [...clients], proposals };
  });
}

/** An earlier try stored it before its answer got through. */
async function already(tx: postgres.TransactionSql, id: string) {
  const clients = await tx`select distinct client_id from public.meeting_topics where meeting_id = ${id} and client_id is not null`;
  const [{ n }] = await tx`select count(*)::int as n from public.changes where meeting_id = ${id}`;
  return { id, clients: clients.map((c) => c.client_id as string), proposals: n as number };
}
