import type postgres from "postgres";
import type { CheckedTopic, MeetingContext, TranscriptLine } from "@office/shared";

/**
 * Meetings in the database (M5), through the server's own connection: the records the extractor
 * may place topics on, and the meeting with its transcript, topics, timeline lines and changes,
 * written in one transaction.
 */
export async function loadContext(sql: postgres.Sql, today: string): Promise<MeetingContext> {
  const clients = await sql<{ id: string; name: string }[]>`select id, name from public.clients where status <> 'closed' order by name`;
  const projects = await sql<{ id: string; client_id: string; name: string }[]>`select id, client_id, name from public.projects`;
  const milestones = await sql<{ id: string; project_id: string; name: string; due_date: string | null }[]>`
    select id, project_id, name, to_char(due_date, 'YYYY-MM-DD') as due_date from public.milestones`;
  const tasks = await sql<{ id: string; project_id: string; title: string; status: string }[]>`select id, project_id, title, status from public.tasks`;
  const promises = await sql<{ id: string; client_id: string; text: string; status: string }[]>`select id, client_id, text, status from public.promises`;
  return {
    today,
    clients: clients.map((c) => ({
      id: c.id,
      name: c.name,
      projects: projects.filter((p) => p.client_id === c.id).map((p) => ({
        id: p.id,
        name: p.name,
        milestones: milestones.filter((m) => m.project_id === p.id).map((m) => ({ id: m.id, name: m.name, dueDate: m.due_date })),
        tasks: tasks.filter((t) => t.project_id === p.id).map((t) => ({ id: t.id, title: t.title, status: t.status })),
      })),
      promises: promises.filter((p) => p.client_id === c.id).map((p) => ({ id: p.id, text: p.text, status: p.status })),
    })),
  };
}

export type MeetingToSave = {
  callId: string;
  zoneId: string | null;
  startedAt: number;
  attendees: string[];
  lines: TranscriptLine[];
  summary: string;
  topics: CheckedTopic[];
  extractor: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Store a meeting; returns its id and the clients whose records it touched. */
export async function saveMeeting(sql: postgres.Sql, m: MeetingToSave): Promise<{ id: string; clients: string[]; proposals: number }> {
  return sql.begin(async (tx) => {
    // Only signed-in people (database ids) are attendees; development name joins are not.
    const attendees = m.attendees.filter((a) => UUID.test(a));
    const known = attendees.length ? (await tx<{ id: string }[]>`select id from public.people where id in ${tx(attendees)}`).map((r) => r.id) : [];
    const [row] = await tx<{ id: string }[]>`
      insert into public.meetings (call_id, zone_id, started_at, attendees, summary, extractor)
      values (${m.callId}, ${m.zoneId}, to_timestamp(${m.startedAt / 1000}), ${known}::uuid[], ${m.summary}, ${m.extractor})
      returning id`;
    await tx`insert into public.meeting_transcripts (meeting_id, lines) values (${row.id}, ${tx.json(m.lines as never)})`;
    const clients = new Set<string>();
    let proposals = 0;
    for (const topic of m.topics) {
      await tx`
        insert into public.meeting_topics (meeting_id, client_id, project_id, title, summary, lines, proposals)
        values (${row.id}, ${topic.clientId}, ${topic.projectId}, ${topic.title}, ${topic.summary}, ${topic.lines}::int[],
                ${tx.json((topic.clientId ? [] : topic.proposals) as never)})`;
      if (!topic.clientId) continue;
      clients.add(topic.clientId);
      await tx`insert into public.timeline (client_id, project_id, kind, text, meeting_id)
        values (${topic.clientId}, ${topic.projectId}, 'meeting', ${`Meeting: ${topic.summary}`.slice(0, 300)}, ${row.id})`;
      for (const p of topic.proposals) {
        await tx`
          insert into public.changes (client_id, target, action, target_id, fields, before, kind, summary, source, meeting_id)
          values (${topic.clientId}, ${p.target}, ${p.action}, ${p.targetId}, ${tx.json(p.fields as never)},
                  ${p.action === "create" ? null : tx`public.row_of(${p.target}, ${p.targetId})`}, ${p.kind}, ${p.summary}, 'meeting', ${row.id})`;
        proposals += 1;
      }
    }
    return { id: row.id, clients: [...clients], proposals };
  });
}
