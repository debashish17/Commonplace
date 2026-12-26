import { createClient } from "@supabase/supabase-js";
import { createRemoteJWKSet, jwtVerify } from "jose";
import postgres from "postgres";
import { DEMO_PEOPLE, Role, demoEmail, roomNamesFor, type DemoKey, type DemoSession } from "@office/shared";
import type { AccessConfig, PersonLookup } from "./identity.js";
import { homeOffice } from "./offices.js";

/**
 * Supabase wiring (M3), all from env and never printed: the token check against the project's
 * signing keys, the people lookup over the service database connection, and demo sign-in.
 */
export interface SupabaseEnv {
  url: string;
  anonKey: string;
  databaseUrl: string;
  /** Shared password of the seeded demo people; absent turns "Try the demo" off. */
  demoPassword: string | null;
}

export function supabaseFromEnv(env: NodeJS.ProcessEnv = process.env): SupabaseEnv | null {
  const url = env.SUPABASE_URL?.trim();
  const anonKey = env.SUPABASE_ANON_KEY?.trim();
  const databaseUrl = env.DATABASE_URL?.trim();
  if (!url || !anonKey || !databaseUrl) return null;
  return { url: url.replace(/\/+$/, ""), anonKey, databaseUrl, demoPassword: env.DEMO_PASSWORD?.trim() || null };
}

/**
 * A database that is not on this machine is only spoken to encrypted: postgres.js would send the
 * records in the clear unless told. An address that says how (`sslmode`) is taken at its word.
 */
export function databaseSsl(databaseUrl: string): "require" | undefined {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    // The error it threw quotes the address, with the password in it.
    throw new Error("DATABASE_URL cannot be read. Write special characters of the password as %-codes: # is %23, / is %2F, ? is %3F");
  }
  const here = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return here || url.searchParams.has("sslmode") || url.searchParams.has("ssl") ? undefined : "require";
}

/** Verifies access tokens with jose against `<url>/auth/v1/.well-known/jwks.json` (ES256 locally). */
export function tokenVerifier(url: string): (token: string) => Promise<{ userId: string; clientId?: string }> {
  const jwks = createRemoteJWKSet(new URL(`${url}/auth/v1/.well-known/jwks.json`));
  return async (token) => {
    const { payload } = await jwtVerify(token, jwks, { audience: "authenticated" });
    if (!payload.sub) throw new Error("no subject");
    // M12: a sign-in given to a connector (Claude, ChatGPT) by Supabase's OAuth server says which.
    const clientId = typeof payload.client_id === "string" && payload.client_id ? payload.client_id : undefined;
    return { userId: payload.sub, ...(clientId && { clientId }) };
  };
}

/** Who a user is here: their role, and the rooms opened (guests) or closed (private clients) to them. */
export function personLookup(sql: postgres.Sql): PersonLookup {
  return async (userId) => {
    const [row] = await sql`
      select p.office_id, o.kind, p.name, p.role, p.look, public.closed_rooms(p.id) as closed, array(select g.zone_id from public.guest_rooms g where g.person_id = p.id order by g.zone_id) as invited,
        (select json_agg(json_build_object('zoneId', r.zone_id, 'client', c.name) order by r.zone_id) from public.room_records r join public.clients c on c.id = r.client_id where r.office_id = p.office_id) as given
      from public.people p join public.offices o on o.id = p.office_id where p.id = ${userId} and (o.ends_at is null or o.ends_at > now())`;
    if (!row) return null;
    const role = Role.parse(row.role);
    const pass = { role, guestRooms: role === "guest" ? (row.invited as string[]) : [], closedRooms: row.closed as string[] };
    return { office: row.office_id as string, demo: row.kind === "demo", name: row.name as string, ...pass, roomNames: roomNamesFor(pass, row.given ?? []), look: row.look ? JSON.stringify(row.look) : "" };
  };
}

/** Signs in as one of the seeded demo people; the password never leaves the server. */
export function demoSignIn(env: SupabaseEnv): ((key: DemoKey) => Promise<DemoSession>) | null {
  const password = env.demoPassword;
  if (!password) return null;
  return async (key) => {
    if (!DEMO_PEOPLE.some((p) => p.key === key)) throw new Error("unknown demo person");
    const client = createClient(env.url, env.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await client.auth.signInWithPassword({ email: demoEmail(key), password });
    if (error || !data.session) throw new Error("demo sign-in failed");
    return { access_token: data.session.access_token, refresh_token: data.session.refresh_token };
  };
}

/**
 * Who will own the team's office (REVIEW.md S12). OWNER_EMAIL is invited as its owner and becomes that
 * by opening their email link. "nobody": with no owner and none named, the first person to sign
 * in would own it, which is fine on a laptop and not on a public address.
 */
export async function nameOwner(sql: postgres.Sql, ownerEmail: string | undefined): Promise<"owned" | "invited" | "nobody"> {
  const home = await homeOffice(sql);
  const [{ owned }] = await sql`select exists (select 1 from public.people where office_id = ${home} and is_owner) as owned`;
  if (owned) return "owned";
  const email = ownerEmail?.trim().toLowerCase();
  if (email && /^[^\s@]+@[^\s@]+$/.test(email)) {
    await sql.begin(async (tx) => {
      await tx`delete from public.invites where office_id = ${home} and is_owner and email <> ${email}`;
      await tx`insert into public.invites (office_id, email, role, is_owner) values (${home}, ${email}, 'admin', true) on conflict (office_id, email) do update set role = 'admin', is_owner = true`;
    });
    return "invited";
  }
  const [{ named }] = await sql`select exists (select 1 from public.invites where office_id = ${home} and is_owner) as named`;
  return named ? "invited" : "nobody";
}

/**
 * Joining with a name and no account is for development (REVIEW.md S13): on when the server was
 * started by `pnpm dev`, or by NAME_JOIN=on; never in production.
 */
export function nameJoinAllowed(env: NodeJS.ProcessEnv, dev: boolean): boolean {
  if (env.NODE_ENV === "production") return false;
  const said = env.NAME_JOIN?.trim().toLowerCase();
  return said === "on" || (dev && said !== "off");
}

/** The room's access settings for this process. */
export function accessFromEnv(env: NodeJS.ProcessEnv = process.env, dev = false): { config: AccessConfig; supabase: SupabaseEnv | null; sql: postgres.Sql | null; close: () => Promise<void> } {
  const supabase = supabaseFromEnv(env);
  const allowNameJoin = nameJoinAllowed(env, dev);
  if (!supabase) return { config: { allowNameJoin }, supabase: null, sql: null, close: async () => {} };
  const sql = postgres(supabase.databaseUrl, { max: 8, onnotice: () => {}, ssl: databaseSsl(supabase.databaseUrl) });
  return {
    config: { verify: tokenVerifier(supabase.url), person: personLookup(sql), allowNameJoin },
    supabase,
    sql,
    close: async () => { await sql.end({ timeout: 2 }); },
  };
}
