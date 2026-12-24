import type postgres from "postgres";
import type { Brief } from "@office/shared";
import { asPerson } from "../access/asPerson.js";

/**
 * The morning brief (M8): your open tasks, promises coming due on clients you work on, changes
 * waiting for you, and recent meetings, all read as you (row-level security applies).
 */
const day = (d: unknown) => new Date(String(d instanceof Date ? d.toISOString() : d)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);

export async function buildBrief(sql: postgres.Sql, personId: string, today: string, horizonDays = 21): Promise<Brief> {
  return asPerson(sql, personId, async (tx) => {
    const tasks = await tx`
      select t.title, t.status, t.due_date, p.name as project, c.name as client, c.id as client_id
      from public.tasks t join public.projects p on p.id = t.project_id join public.clients c on c.id = p.client_id
      where t.owner_id = ${personId} and t.status <> 'done' order by t.due_date nulls last, t.created_at`;
    const promises = await tx`
      select pr.text, pr.due_date, c.name as client, c.id as client_id
      from public.promises pr join public.clients c on c.id = pr.client_id
      where pr.status = 'open' and pr.due_date is not null and pr.due_date <= ${today}::date + ${horizonDays}::int
        and (public.is_admin() or exists (select 1 from public.client_team t where t.client_id = c.id and t.person_id = ${personId}))
      order by pr.due_date`;
    const [{ n: needsMe }] = await tx`select count(*)::int as n from public.changes where status = 'pending' and public.can_approve(client_id, kind) and proposed_by is distinct from ${personId}`;
    const meetings = await tx`select summary, ended_at from public.meetings where ended_at >= ${today}::date - 2::int order by ended_at desc limit 3`;
    const brief: Brief = {
      date: today,
      tasks: tasks.map((t) => ({ title: t.title, project: t.project, client: t.client, status: t.status, dueDate: t.due_date ? iso(t.due_date) : null, clientId: t.client_id })),
      promisesDue: promises.map((p) => ({ text: p.text, client: p.client, dueDate: iso(p.due_date), overdue: iso(p.due_date) < today, clientId: p.client_id })),
      needsMe: needsMe as number,
      meetings: meetings.map((m) => ({ summary: m.summary, endedAt: (m.ended_at as Date).toISOString() })),
      lines: [],
    };
    const blocked = brief.tasks.filter((t) => t.status === "blocked");
    brief.lines = [
      brief.tasks.length ? `You have ${brief.tasks.length} open task${brief.tasks.length === 1 ? "" : "s"}${blocked.length ? `, ${blocked.length} blocked (${blocked.map((t) => t.title).join(", ")})` : ""}.` : "You have no open tasks.",
      ...brief.promisesDue.map((p) => `${p.overdue ? "Overdue" : "Due"} ${day(p.dueDate)}: ${p.text} (${p.client}).`),
      brief.needsMe ? `${brief.needsMe} change${brief.needsMe === 1 ? " waits" : "s wait"} for your approval.` : "Nothing waits for your approval.",
      ...brief.meetings.map((m) => `Recent meeting: ${m.summary}`),
    ];
    return brief;
  });
}

/** Promises due within `days` (or overdue): the reminder said when someone arrives. */
export async function dueReminder(sql: postgres.Sql, personId: string, today: string, days = 7): Promise<string | null> {
  const brief = await buildBrief(sql, personId, today, days);
  if (!brief.promisesDue.length) return null;
  const first = brief.promisesDue[0];
  const more = brief.promisesDue.length - 1;
  return `Reminder: ${first.overdue ? "overdue" : `due ${day(first.dueDate)}`}, ${first.text} (${first.client})${more ? `, and ${more} more promise${more === 1 ? "" : "s"}` : ""}. See My day.`;
}
