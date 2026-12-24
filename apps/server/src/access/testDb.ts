import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

/**
 * The local Supabase database for row-level security tests (`pnpm db:start`, `pnpm db:reset`).
 * Each case signs in as a seeded demo person inside a transaction that is always rolled back.
 * `seeded` is false when no database answers; the tests skip then.
 */
const envFile = fileURLToPath(new URL("../../../../.env.local", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);
const url = process.env.DATABASE_URL;
export const sql = url ? postgres(url, { onnotice: () => {}, connect_timeout: 3, max: 2 }) : null;
const reachable = sql ? await sql`select 1`.then(() => true, () => false) : false;
export const seeded = reachable && sql ? (await sql`select count(*)::int as n from public.people where is_demo`)[0].n === 4 : false;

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
  for (const row of await sql!`select id, email from public.people where is_demo`) {
    demo[String(row.email).split("@")[0]] = { id: row.id as string, email: row.email as string };
  }
}

export const clientId = async (name: string): Promise<string> => (await sql!`select id from public.clients where name = ${name}`)[0].id as string;
