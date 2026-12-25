import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { homeOffice } from "./offices.js";

/**
 * The local Supabase database for row-level security tests (`pnpm db:start`, `pnpm db:reset`).
 * Each case signs in as a seeded demo person inside a transaction that is always rolled back.
 * `seeded` is false when no database answers; the tests skip then, unless DB_TESTS=required (CI).
 */
const envFile = fileURLToPath(new URL("../../../../.env.local", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);
const url = process.env.DATABASE_URL;
export const sql = url ? postgres(url, { onnotice: () => {}, connect_timeout: 3, max: 2 }) : null;
const reachable = sql ? await sql`select 1`.then(() => true, () => false) : false;
/** The seeded office. Copies made by trying the demo are other offices, and none of the tests' business. */
export const office: string = reachable && sql ? await homeOffice(sql) : "";
export const seeded = reachable && sql ? (await sql`select count(*)::int as n from public.people where is_demo and office_id = ${office}`)[0].n === 4 : false;
if (!seeded && process.env.DB_TESTS === "required") throw new Error("DB_TESTS=required, but no seeded local database answers");
if (seeded) {
  // The tests know the demo office by its dates and counts: say so when it has been used since.
  const [now] = await sql!`
    with ours as (select id from public.clients where office_id = ${office})
    select (select count(*)::int from ours) as clients, (select count(*)::int from public.meetings where office_id = ${office}) as meetings,
           (select count(*)::int from public.changes where client_id in (select id from ours)) as changes,
           (select m.due_date::text from public.milestones m join public.projects p on p.id = m.project_id where m.name = 'Go-live' and p.client_id in (select id from ours) limit 1) as go_live`;
  if (now.clients !== 3 || now.meetings !== 0 || now.changes !== 6 || now.go_live !== "2027-01-29") {
    throw new Error("The local demo office was used since it was seeded, so these tests cannot rely on it. Put it back with `node apps/server/scripts/seed.mjs`, or with `pnpm db:reset` if it has clients of your own (that empties the local database).");
  }
}

export type Tx = postgres.TransactionSql;
const ROLLBACK = new Error("rollback");

export async function as<T>(who: { id: string; email?: string } | null, run: (tx: Tx) => Promise<T>): Promise<T> {
  let out: T | undefined;
  await sql!
    .begin(async (tx) => {
      if (who) {
        await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: who.id, role: "authenticated", email: who.email ?? "" })}, true)`;
        await tx`set local role authenticated`;
      }
      out = await run(tx);
      throw ROLLBACK;
    })
    .catch((e: unknown) => {
      if (e !== ROLLBACK) throw e;
    });
  return out as T;
}

/** The demo people by key: admin, lead, member, guest. */
export const demo: Record<string, { id: string; email: string }> = {};
if (seeded) {
  for (const row of await sql!`select id, email from public.people where is_demo and office_id = ${office}`) {
    demo[String(row.email).split("@")[0]] = { id: row.id as string, email: row.email as string };
  }
}

export const clientId = async (name: string): Promise<string> => (await sql!`select id from public.clients where office_id = ${office} and name = ${name}`)[0].id as string;
