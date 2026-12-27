import { randomUUID } from "node:crypto";
import type { Tx } from "./testDb.js";

/** Looking at every table of the database, for the tests of who reads what. The list is the database's own, so a new table is covered from the day it is added. */
export const tables = async (tx: Tx): Promise<string[]> =>
  (await tx`select c.oid::regclass::text as name from pg_class c
    where c.relkind in ('r', 'p', 'v', 'm') and (c.relnamespace = 'public'::regnamespace or c.oid = 'storage.objects'::regclass) order by 1`).map((r) => r.name as string);

/** How many rows of each table whoever is signed in reads. */
export async function counts(tx: Tx): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const table of await tables(tx)) {
    out[table] = await tx.savepoint((s) => s`select 1 from ${s(table)}`).then((r) => r.length, (e: { code?: string }) => {
      if (e.code !== "42501") throw e; // no right to the table at all
      return 0;
    });
  }
  return out;
}

/** The tables they read anything of. */
export const reads = async (tx: Tx): Promise<string[]> => Object.entries(await counts(tx)).filter(([, n]) => n > 0).map(([table]) => table);

/** Something in every table of an office that has the demo's people and records. The guest and the member were in the meeting. */
export async function fillOffice(tx: Tx, { office, guest, member, acme }: { office: string; guest: string; member: string; acme: string }): Promise<{ topic: string; line: string; page: string; invited: string; file: string }> {
  const [project] = await tx`select id from public.projects where client_id = ${acme} limit 1`;
  const [m] = await tx`insert into public.meetings (office_id, call_id, started_at, attendees) values (${office}, 'outsiders', now(), ${[guest, member]}::uuid[]) returning id`;
  await tx`insert into public.meeting_summaries (meeting_id, text) values (${m.id}, 'Go-live may slip.')`;
  await tx`insert into public.meeting_transcripts (meeting_id, lines) values (${m.id}, '[]')`;
  await tx`insert into public.meeting_topics (meeting_id, client_id, title, summary) values (${m.id}, ${acme}, 'Go-live', 'It may slip.')`;
  const [topic] = await tx`insert into public.meeting_topics (meeting_id, title, summary) values (${m.id}, 'Whose?', 'Nobody said.') returning id`;
  const draft = randomUUID();
  await tx`insert into public.meeting_drafts (id, office_id, call_id, started_at) values (${draft}, ${office}, 'outsiders', now())`;
  await tx`insert into public.meeting_draft_lines (draft_id, n, speaker_id, speaker, text, at) values (${draft}, 0, ${member}, 'Priya', 'Hello', now())`;
  await tx`insert into public.ada_drafts (person_id, title, body) values (${member}, 'Follow-up', 'Hi Alex')`;
  await tx`insert into public.ai_usage (person_id, office_id, feature, model, outcome) values (${member}, ${office}, 'ask', 'test', 'model')`;
  await tx`insert into public.chat_messages (office_id, channel, from_id, from_name, text) values (${office}, 'office', ${member}, 'Priya', 'Hello')`;
  await tx`insert into public.chat_reads (person_id, channel) values (${member}, 'outsiders')`;
  const file = `${member}/outsiders.txt`;
  await tx`insert into public.documents (office_id, client_id, name, path, uploaded_by) values (${office}, ${acme}, 'notes.txt', ${file}, ${member})`;
  await tx`insert into storage.objects (bucket_id, name, owner) values ('documents', ${file}, ${member})`;
  const invited = `outsiders-${office}@demo.commonplace.test`;
  await tx`insert into public.invites (office_id, email, role) values (${office}, ${invited}, 'member')`;
  await tx`insert into public.project_team (project_id, person_id) values (${project.id}, ${member}) on conflict do nothing`;
  await tx`insert into public.room_notes (zone_id, client_id, author_id, text) values ('acme_room', ${acme}, ${member}, 'Decided: Friday')`;
  const pages = await tx`insert into public.brain_pages (office_id, key, kind, title) values (${office}, 'outsiders:1', 'topic', 'Outsiders one'), (${office}, 'outsiders:2', 'topic', 'Outsiders two') returning id`;
  await tx`insert into public.brain_links (from_page, to_page) values (${pages[0].id}, ${pages[1].id})`;
  const [line] = await tx`insert into public.brain_lines (page_id, text, source_kind) values (${pages[0].id}, 'For the team', 'person') returning id`;
  await tx`insert into public.brain_summaries (page_id, claims, model, inputs) values (${pages[0].id}, '[]', 'test', 'x')`;
  await tx`insert into public.search_docs (office_id, kind, ref_id, title, body, hash) values (${office}, 'brain', ${pages[0].id}, 'Outsiders', 'For the team', 'x')`;
  await tx`insert into public.data_versions (office_id, name) values (${office}, 'outsiders')`;
  await tx`insert into public.sync_marks (office_id, name, mark) values (${office}, 'outsiders', 'x')`;
  await tx`insert into public.connector_calls (office_id, person_id, connector, tool, ok) values (${office}, ${member}, 'Claude', 'search', true)`;
  await tx`insert into public.visitor_notes (kind, name, email, message, page) values ('feedback', 'A visitor', 'visitor@outsiders.test', 'Only the operator reads this', '/contact')`;
  await tx`insert into public.site_counts (kind, path, label, count) values ('visit', '/outsiders', ${office.slice(0, 8)}, 1)`;
  return { topic: topic.id, line: line.id, page: pages[0].id, invited, file };
}
