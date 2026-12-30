import type postgres from "postgres";
import type { CountedKind, OperatorNote, OperatorOffice, OperatorTop, OperatorView, SiteEvent } from "@office/shared";
import { homeOffice, newOffice } from "./access/offices.js";

/**
 * The operator's page (2026-12-28): the person who owns the first office, the developer who runs
 * this Commonplace, sees every office, what visitors sent, and how the site is used; makes an
 * office for a request, and deletes one. Nobody else gets anything from these routes.
 */
export function operatorDesk(sql: postgres.Sql | postgres.TransactionSql) {
  // inside a transaction already (the tests), a savepoint; else a transaction of its own
  const atOnce = <T,>(run: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> =>
    ('savepoint' in sql ? sql.savepoint(run) : (sql as postgres.Sql).begin(run)) as Promise<T>;
  /** Whether this person runs the place: the owner of the first office. */
  const isOperator = async (personId: string): Promise<boolean> => {
    const home = await homeOffice(sql);
    const [row] = await sql`select 1 from public.people where id = ${personId} and office_id = ${home} and is_owner`;
    return Boolean(row);
  };

  /** A day's count, one more (or `by`). */
  const count = async (kind: CountedKind, path = "", label = "", by = 1): Promise<void> => {
    await sql`insert into public.site_counts (kind, path, label, count) values (${kind}, ${path}, ${label}, ${by})
      on conflict (day, kind, path, label) do update set count = public.site_counts.count + excluded.count`;
  };

  async function view(days = 30): Promise<OperatorView> {
    const home = await homeOffice(sql);
    const offices = await sql`
      select o.id, o.name, o.kind, o.created_at,
        (select p.email from public.people p where p.office_id = o.id and p.is_owner limit 1) as owner,
        (select i.email from public.invites i where i.office_id = o.id and i.is_owner limit 1) as owner_invited,
        (select count(*)::int from public.people p where p.office_id = o.id and not p.is_demo) as people,
        (select count(*)::int from public.invites i where i.office_id = o.id) as invites,
        (select count(*)::int from public.clients c where c.office_id = o.id) as clients,
        (select count(*)::int from public.meetings m where m.office_id = o.id) as meetings,
        (select coalesce(sum(u.input_tokens + u.output_tokens), 0)::int from public.ai_usage u where u.office_id = o.id and u.at > now() - interval '1 day') as ai_today,
        (select coalesce(sum(u.input_tokens + u.output_tokens), 0)::int from public.ai_usage u where u.office_id = o.id and u.at > now() - interval '7 days') as ai_week,
        greatest(
          (select max(c.at) from public.chat_messages c where c.office_id = o.id),
          (select max(u.at) from public.ai_usage u where u.office_id = o.id),
          (select max(a.last_sign_in_at) from public.people p join auth.users a on a.id = p.id where p.office_id = o.id and not p.is_demo)
        ) as last_active
      from public.offices o where o.kind = 'team' order by o.created_at`;
    const [demos] = await sql`
      select count(*) filter (where ends_at > now())::int as open,
        count(*) filter (where created_at > date_trunc('day', now()))::int as today
      from public.offices where kind = 'demo'`;
    const notes = await sql`
      select id, kind, name, email, team, message, page, created_at, status, person_id is not null as signed_in, office_id
      from public.visitor_notes order by (status = 'new') desc, created_at desc limit 200`;
    const daily = await sql`
      select day::text, kind, sum(count)::int as n from public.site_counts
      where day > (now() at time zone 'utc')::date - ${days}::int group by day, kind order by day`;
    const top = (kind: string) => sql`
      select path, label, sum(count)::int as n from public.site_counts
      where kind = ${kind} and day > (now() at time zone 'utc')::date - ${days}::int
      group by path, label order by n desc limit 15`;
    const byDay = new Map<string, Partial<Record<CountedKind, number>>>();
    for (const r of daily) byDay.set(r.day as string, { ...byDay.get(r.day as string), [r.kind as CountedKind]: r.n as number });
    const tops = (rows: postgres.RowList<postgres.Row[]>): OperatorTop[] => rows.map((r) => ({ path: r.path as string, label: r.label as string, count: r.n as number }));
    const iso = (t: unknown) => (t ? new Date(t as string).toISOString() : null);
    return {
      offices: offices.map((o): OperatorOffice => ({
        id: o.id, name: o.name, kind: o.kind, createdAt: iso(o.created_at)!, owner: o.owner ?? null, ownerInvited: o.owner ? null : o.owner_invited ?? null,
        people: o.people, invites: o.invites, clients: o.clients, meetings: o.meetings, aiTokensToday: o.ai_today, aiTokensWeek: o.ai_week,
        lastActive: iso(o.last_active), home: o.id === home,
      })),
      demos: { open: demos.open as number, startedToday: demos.today as number },
      notes: notes.map((n): OperatorNote => ({
        id: n.id, kind: n.kind, name: n.name, email: n.email, team: n.team, message: n.message, page: n.page,
        createdAt: iso(n.created_at)!, status: n.status, signedIn: n.signed_in, officeId: n.office_id ?? null,
      })),
      days: [...byDay].map(([day, counts]) => ({ day, counts })),
      pages: tops(await top("visit")),
      clicks: tops(await top("click")),
      faults: tops(await top("error")),
    };
  }

  return {
    isOperator,
    view,
    /** What a page says happened: one more for that day. */
    seen: (e: SiteEvent) => count(e.kind, e.path, e.label),
    /** The server's own counts: a request sent, an office made. */
    count,
    async makeOffice(name: string, email: string) {
      const made = await newOffice(sql, name, email);
      await count("office");
      return made;
    },
    async noteDone(id: string, done: boolean): Promise<void> {
      await sql`update public.visitor_notes set status = ${done ? "done" : "new"} where id = ${id}`;
    },
    /** A team's office, by its id and its name typed again; never the first office. */
    async deleteOffice(id: string, name: string): Promise<void> {
      const home = await homeOffice(sql);
      if (id === home) throw new OperatorRefusal("the first office is yours: it is not deleted from here");
      const [o] = await sql`select name, kind from public.offices where id = ${id}`;
      if (!o || o.kind !== "team") throw new OperatorRefusal("there is no such office");
      if (o.name !== name) throw new OperatorRefusal("type the office's name exactly to delete it");
      // Uploaded files are kept by Supabase's storage, which only its own API deletes (and this
      // server holds no key for it): those go first, by hand, or they would outlive the office.
      const folders = await sql`
        select distinct (storage.foldername(s.name))[1] as folder from storage.objects s
        where s.bucket_id = 'documents' and (storage.foldername(s.name))[1] in (select p.id::text from public.people p where p.office_id = ${id})`;
      if (folders.length) throw new OperatorRefusal(`it has uploaded files: delete the folder${folders.length === 1 ? "" : "s"} ${folders.map((f) => f.folder as string).join(", ")} in Supabase, Storage, documents, first`);
      // Its people's accounts go with it; nothing of theirs is left to sign in to.
      await atOnce(async (tx) => {
        const people = await tx`select id from public.people where office_id = ${id}`;
        await tx`delete from public.offices where id = ${id}`;
        if (people.length) await tx`delete from auth.users where id in ${tx(people.map((p) => p.id as string))}`;
      });
    },
  };
}

export class OperatorRefusal extends Error {}
export type OperatorDesk = ReturnType<typeof operatorDesk>;
