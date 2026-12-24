import type postgres from "postgres";
import { addDays, type Brief } from "@office/shared";
import { asPerson } from "../access/asPerson.js";
import { dateColumn, happenedOn } from "../clock.js";

/**
 * The morning brief (M8): your open tasks, promises coming due on clients you work on, changes
 * waiting for you, and recent meetings, all read as you (row-level security applies).
 */
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** A meeting as this person may read it: its summary, or the topics they may see. */
export function recentMeetings(tx: postgres.TransactionSql, limit: number) {
  return tx<{ id: string; ended_at: Date; summary: string }[]>`
    select * from (
      select m.id, m.ended_at, coalesce(s.text, (select string_agg(t.title || ': ' || t.summary, ' ' order by t.created_at) from public.meeting_topics t where t.meeting_id = m.id)) as summary
      from public.meetings m left join public.meeting_summaries s on s.meeting_id = m.id) seen
    where summary is not null order by ended_at desc limit ${limit}`;
}

export async function buildBrief(sql: postgres.Sql, personId: string, today: string, horizonDays = 21): Promise<Brief> {
  return asPerson(sql, personId, async (tx) => {
    const tasks = await tx`
      select t.id, t.title, t.status, t.due_date, p.name as project, c.name as client, c.id as client_id
      from public.tasks t join public.projects p on p.id = t.project_id join public.clients c on c.id = p.client_id
      where t.owner_id = ${personId} and t.status <> 'done' order by t.due_date nulls last, t.created_at`;
    const promises = await tx`
      select pr.id, pr.text, pr.due_date, c.name as client, c.id as client_id
      from public.promises pr join public.clients c on c.id = pr.client_id
      where pr.status = 'open' and pr.due_date is not null and pr.due_date <= ${today}::date + ${horizonDays}::int
        and (public.is_admin() or exists (select 1 from public.client_team t where t.client_id = c.id and t.person_id = ${personId}))
      order by pr.due_date`;
    // The same changes the Approvals badge counts, your own through Ada included.
    const [{ n: needsMe }] = await tx`select count(*)::int as n from public.changes where status = 'pending' and public.can_approve(client_id, kind)`;
    const meetings = (await recentMeetings(tx, 3)).filter((m) => happenedOn(m.ended_at) >= addDays(today, -2));
    const brief: Brief = {
      date: today,
      tasks: tasks.map((t) => ({ id: t.id, title: t.title, project: t.project, client: t.client, status: t.status, dueDate: dateColumn(t.due_date), clientId: t.client_id })),
      promisesDue: promises.map((p) => {
        const dueDate = dateColumn(p.due_date)!;
        return { id: p.id, text: p.text, client: p.client, dueDate, overdue: dueDate < today, clientId: p.client_id };
      }),
      needsMe: needsMe as number,
      meetings: meetings.map((m) => ({ id: m.id, summary: m.summary, endedAt: m.ended_at.toISOString() })),
      lines: [],
    };
    return { ...brief, lines: briefLines(brief) };
  });
}

/** The brief in sentences; `cite` puts the number of a record after its name (Ada's sources). */
export function briefLines(brief: Brief, cite: (recordId: string) => string = () => ""): string[] {
  const count = (status: (t: Brief["tasks"][number]) => boolean, word: string) => {
    const some = brief.tasks.filter(status);
    return some.length ? `, ${some.length} ${word} (${some.map((t) => `${t.title}${cite(t.id)}`).join(", ")})` : "";
  };
  return [
    brief.tasks.length
      ? `You have ${brief.tasks.length} open task${brief.tasks.length === 1 ? "" : "s"}${count((t) => t.status === "blocked", "blocked")}${count((t) => t.dueDate !== null && t.dueDate < brief.date, "late")}.`
      : "You have no open tasks.",
    ...brief.promisesDue.map((p) => `${p.overdue ? "Overdue" : "Due"} ${weekday(p.dueDate)}: ${p.text} (${p.client})${cite(p.id)}.`),
    brief.needsMe ? `${brief.needsMe} change${brief.needsMe === 1 ? " waits" : "s wait"} for your approval.` : "Nothing waits for your approval.",
    ...brief.meetings.map((m) => `Recent meeting: ${m.summary}`),
  ];
}

/** Promises due within `days` (or overdue): the reminder said when someone arrives. */
export async function dueReminder(sql: postgres.Sql, personId: string, today: string, days = 7): Promise<string | null> {
  const brief = await buildBrief(sql, personId, today, days);
  if (!brief.promisesDue.length) return null;
  const first = brief.promisesDue[0];
  const more = brief.promisesDue.length - 1;
  return `Reminder: ${first.overdue ? "overdue" : `due ${weekday(first.dueDate)}`}, ${first.text} (${first.client})${more ? `, and ${more} more promise${more === 1 ? "" : "s"}` : ""}. See My day.`;
}
