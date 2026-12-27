import type postgres from "postgres";

/**
 * The offices in this database: the team's own, and a private copy of the demo office for each
 * visitor of the public demo (demo/copies.ts). Somebody belongs to one office. Row-level security
 * keeps offices apart for people; what the server does on its own connection names its office.
 */

/** Where somebody belongs: nowhere, once their demo has ended. */
export async function officeOf(sql: postgres.Sql, personId: string): Promise<string | null> {
  const [row] = await sql`
    select p.office_id from public.people p join public.offices o on o.id = p.office_id
    where p.id = ${personId} and (o.ends_at is null or o.ends_at > now())`;
  return (row?.office_id as string | undefined) ?? null;
}

/** Whether this is a visitor's copy of the demo office; one that is gone was. */
export async function isDemo(sql: postgres.Sql, office: string): Promise<boolean> {
  const [row] = await sql`select kind from public.offices where id = ${office}`;
  return row?.kind !== "team";
}

/** The team's own office: the first one there is. */
export async function homeOffice(sql: postgres.Sql | postgres.TransactionSql): Promise<string> {
  const [row] = await sql`select id from public.offices where kind = 'team' order by created_at, id limit 1`;
  if (!row) throw new Error("the database has no office: run the migrations");
  return row.id as string;
}

export type NewOffice = { id: string; name: string; owner: string };

/**
 * A team's own office, for somebody who asked for one (`pnpm office:new`, 2026-12-28): empty, with
 * `owner` invited as its owner. They sign in with the email link and land in it as its admin, and
 * invite their team from there. Strangers cannot make offices themselves (docs/rethink/DEPLOY.md).
 */
export async function newOffice(sql: postgres.Sql | postgres.TransactionSql, name: string, ownerEmail: string): Promise<NewOffice> {
  const title = name.trim();
  const owner = ownerEmail.trim().toLowerCase();
  if (title.length < 1 || title.length > 60) throw new Error("an office's name is 1 to 60 characters");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(owner)) throw new Error(`${ownerEmail} is not an email address`);
  const run = async (tx: postgres.TransactionSql): Promise<NewOffice> => {
    const [member] = await tx`
      select o.name from public.people p join public.offices o on o.id = p.office_id
      where lower(p.email) = ${owner} and o.kind = 'team'`;
    if (member) throw new Error(`${owner} is already in the office "${member.name}": somebody belongs to one office`);
    const [owning] = await tx`
      select o.name from public.invites i join public.offices o on o.id = i.office_id where lower(i.email) = ${owner} and i.is_owner`;
    if (owning) throw new Error(`${owner} is already invited to own "${owning.name}"`);
    const [same] = await tx`select 1 from public.offices where kind = 'team' and lower(name) = lower(${title})`;
    if (same) throw new Error(`there is an office called "${title}" already`);
    const [made] = await tx`insert into public.offices (name, kind) values (${title}, 'team') returning id`;
    await tx`insert into public.invites (office_id, email, role, is_owner) values (${made.id}, ${owner}, 'admin', true)`;
    // their request for it, if they asked on the site, is answered
    await tx`update public.visitor_notes set status = 'done', office_id = ${made.id} where kind = 'access' and status = 'new' and lower(email) = ${owner}`;
    return { id: made.id as string, name: title, owner };
  };
  return "savepoint" in sql ? run(sql) : (sql as postgres.Sql).begin(run) as Promise<NewOffice>;
}
