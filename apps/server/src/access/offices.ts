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
export async function homeOffice(sql: postgres.Sql): Promise<string> {
  const [row] = await sql`select id from public.offices where kind = 'team' order by created_at, id limit 1`;
  if (!row) throw new Error("the database has no office: run the migrations");
  return row.id as string;
}
