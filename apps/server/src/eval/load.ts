import type postgres from "postgres";
import { homeOffice } from "../access/offices.js";
import type { Corpus } from "./corpus.js";

/**
 * Write the corpus into the LOCAL database, replacing every client record there (the demo office
 * is re-seeded afterwards with `node apps/server/scripts/seed.mjs`). People get an auth user each,
 * with no password: the evaluation signs in as them through row-level security, never by login.
 */
export async function loadCorpus(sql: postgres.Sql, corpus: Corpus): Promise<void> {
  const url = String(process.env.DATABASE_URL ?? "");
  if (!/@(127\.0\.0\.1|localhost)(:\d+)?\//.test(url)) throw new Error("the evaluation only loads into a local database");
  const office = await homeOffice(sql);
  await sql.begin(async (tx) => {
    await tx`delete from public.search_docs where office_id = ${office}`;
    await tx`delete from public.brain_pages where office_id = ${office}`;
    await tx`delete from public.meetings where office_id = ${office}`;
    await tx`delete from public.clients where office_id = ${office}`;
    await tx`delete from auth.users where email like '%@eval.test'`;
    for (const p of corpus.people) {
      await tx`insert into auth.users (id, instance_id, aud, role, email, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
               values (${p.id}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', ${p.email}, now(), now(), '{}'::jsonb, '{}'::jsonb)`;
      await tx`insert into public.people (id, office_id, name, email, role) values (${p.id}, ${office}, ${p.name}, ${p.email}, ${p.role})`;
    }
    const pid = (k: string) => corpus.people.find((p) => p.key === k)!.id;
    for (const c of corpus.clients) {
      await tx`insert into public.clients (id, office_id, name, status, is_private, contact_name, contact_role) values (${c.id}, ${office}, ${c.name}, ${c.status}, ${c.private}, ${c.contact.name}, ${c.contact.role})`;
      for (const k of c.team) await tx`insert into public.client_team (client_id, person_id, is_lead) values (${c.id}, ${pid(k)}, ${k === c.lead})`;
      for (const p of c.projects) {
        await tx`insert into public.projects (id, client_id, name) values (${p.id}, ${c.id}, ${p.name})`;
        for (const m of p.milestones) await tx`insert into public.milestones (id, project_id, name, due_date, status) values (${m.id}, ${p.id}, ${m.name}, ${m.due}, ${m.status})`;
        for (const t of p.tasks) await tx`insert into public.tasks (id, project_id, title, owner_id, due_date, status, note) values (${t.id}, ${p.id}, ${t.title}, ${pid(t.owner)}, ${t.due}, ${t.status}, ${t.note})`;
      }
      for (const pr of c.promises) await tx`insert into public.promises (id, client_id, text, owner_id, due_date, status) values (${pr.id}, ${c.id}, ${pr.text}, ${pid(pr.owner)}, ${pr.due}, ${pr.status})`;
      const projectOf = (key: string | null) => (key ? c.projects.find((p) => p.key === key)!.id : null);
      for (const l of c.timeline) await tx`insert into public.timeline (id, client_id, project_id, kind, text, actor_id, at) values (${l.id}, ${c.id}, ${projectOf(l.project)}, ${l.project ? "change" : "note"}, ${l.text}, ${pid(c.lead)}, ${`${l.at}T10:00:00Z`})`;
      for (const ch of c.proposals) {
        const m = c.projects.flatMap((p) => p.milestones).find((x) => x.key === ch.milestone)!;
        await tx`insert into public.changes (id, client_id, target, action, target_id, fields, before, kind, summary, source, proposed_by, status, decided_by, decided_at)
                 values (${ch.id}, ${c.id}, 'milestone', 'update', ${m.id}, ${tx.json({ due_date: ch.date })}, public.row_of('milestone', ${m.id}), 'everyday', ${ch.summary}, 'meeting', ${pid(c.team[0])},
                         ${ch.status}, ${ch.status === "rejected" ? pid(c.lead) : null}, ${ch.status === "rejected" ? `${m.due}T09:00:00Z` : null})`;
      }
      for (const t of c.topics) {
        await tx`insert into public.meetings (id, office_id, call_id, started_at, ended_at, attendees) values (${t.meetingId}, ${office}, ${`eval-${c.key}`}, ${`${t.at}T09:00:00Z`}, ${`${t.at}T09:30:00Z`}, ${c.team.map(pid)}::uuid[])`;
        await tx`insert into public.meeting_summaries (meeting_id, text) values (${t.meetingId}, ${t.summary})`;
        await tx`insert into public.meeting_topics (id, meeting_id, client_id, project_id, title, summary) values (${t.id}, ${t.meetingId}, ${c.id}, ${c.projects[1].id}, ${t.title}, ${t.summary})`;
      }
    }
  });
}
