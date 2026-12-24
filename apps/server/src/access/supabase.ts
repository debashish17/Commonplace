import { createClient } from "@supabase/supabase-js";
import { createRemoteJWKSet, jwtVerify } from "jose";
import postgres from "postgres";
import { DEMO_PEOPLE, Role, type DemoKey, type DemoSession } from "@office/shared";
import type { AccessConfig, PersonLookup } from "./identity.js";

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

/** Verifies access tokens with jose against `<url>/auth/v1/.well-known/jwks.json` (ES256 locally). */
export function tokenVerifier(url: string): (token: string) => Promise<{ userId: string }> {
  const jwks = createRemoteJWKSet(new URL(`${url}/auth/v1/.well-known/jwks.json`));
  return async (token) => {
    const { payload } = await jwtVerify(token, jwks, { audience: "authenticated" });
    if (!payload.sub) throw new Error("no subject");
    return { userId: payload.sub };
  };
}

export function personLookup(sql: postgres.Sql): PersonLookup {
  return async (userId) => {
    const [row] = await sql<{ name: string; role: string }[]>`select name, role from public.people where id = ${userId}`;
    if (!row) return null;
    const role = Role.parse(row.role);
    const rooms = role === "guest" ? await sql<{ zone_id: string }[]>`select zone_id from public.guest_rooms where person_id = ${userId}` : [];
    return { name: row.name, role, guestRooms: rooms.map((r) => r.zone_id) };
  };
}

export const demoEmail = (key: DemoKey): string => `${key}@demo.commonplace.test`;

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

/** The room's access settings for this process. Name joins stay on outside production. */
export function accessFromEnv(env: NodeJS.ProcessEnv = process.env): { config: AccessConfig; supabase: SupabaseEnv | null; sql: postgres.Sql | null; close: () => Promise<void> } {
  const supabase = supabaseFromEnv(env);
  const allowNameJoin = env.NODE_ENV !== "production" && env.NAME_JOIN !== "off";
  if (!supabase) return { config: { allowNameJoin }, supabase: null, sql: null, close: async () => {} };
  const sql = postgres(supabase.databaseUrl, { max: 4, onnotice: () => {} });
  return {
    config: { verify: tokenVerifier(supabase.url), person: personLookup(sql), allowNameJoin },
    supabase,
    sql,
    close: async () => { await sql.end({ timeout: 2 }); },
  };
}
