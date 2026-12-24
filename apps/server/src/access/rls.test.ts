import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";

/**
 * Row-level security against the local Supabase database (`pnpm db:start`, `pnpm db:reset`).
 * Each case signs in as a seeded demo person inside a transaction that is always rolled back.
 * Skipped when no database answers.
 */
const envFile = fileURLToPath(new URL("../../../../.env.local", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);
const url = process.env.DATABASE_URL;
const sql = url ? postgres(url, { onnotice: () => {}, connect_timeout: 3, max: 2 }) : null;
const reachable = sql ? await sql`select 1`.then(() => true, () => false) : false;
const seeded = reachable && sql ? (await sql`select count(*)::int as n from public.people where is_demo`)[0].n === 4 : false;

type Tx = postgres.TransactionSql;
const ROLLBACK = new Error("rollback");

async function as<T>(who: { id: string; email?: string } | null, run: (tx: Tx) => Promise<T>): Promise<T> {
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

const demo: Record<string, { id: string; email: string }> = {};
if (seeded) {
  for (const row of await sql!`select id, email from public.people where is_demo`) {
    demo[String(row.email).split("@")[0]] = { id: row.id as string, email: row.email as string };
  }
}
const clientId = async (name: string): Promise<string> => (await sql!`select id from public.clients where name = ${name}`)[0].id as string;
const names = (rows: readonly Record<string, unknown>[]) => rows.map((r) => String(r.name)).sort();

afterAll(async () => {
  await sql?.end();
});

describe.runIf(seeded)("row-level security (seeded demo office)", () => {
  it("shows each role the clients it may see (Q48)", async () => {
    const see = (key: string) => as(demo[key], (tx) => tx`select name from public.clients`);
    expect(names(await see("admin"))).toEqual(["Acme Co", "Globex", "Initech"]);
    expect(names(await see("lead"))).toEqual(["Acme Co", "Initech"]);
    expect(names(await see("member"))).toEqual(["Acme Co", "Initech"]);
    expect(await see("guest")).toHaveLength(0);
  });

  it("hides private clients' projects and teams too", async () => {
    const projects = await as(demo.member, (tx) => tx`select name from public.projects`);
    expect(names(projects)).toEqual(["Onboarding", "Website relaunch"]);
    const globex = await clientId("Globex");
    expect(await as(demo.lead, (tx) => tx`select * from public.client_team where client_id = ${globex}`)).toHaveLength(0);
  });

  it("lets everyone in the office read names, but not emails", async () => {
    expect(await as(demo.guest, (tx) => tx`select name from public.people`)).toHaveLength(4);
    await expect(as(demo.member, (tx) => tx`select email from public.people`)).rejects.toThrow(/permission denied/);
    const dir = await as(demo.member, (tx) => tx`select name, email from public.people_directory()`);
    expect(dir.filter((r) => r.email !== null)).toHaveLength(1); // only their own
    const all = await as(demo.admin, (tx) => tx`select email from public.people_directory()`);
    expect(all.every((r) => r.email !== null)).toBe(true);
  });

  it("refuses direct writes; changes go through the checked functions", async () => {
    await expect(as(demo.admin, (tx) => tx`update public.clients set name = 'x'`)).rejects.toThrow(/permission denied/);
    await expect(as(demo.admin, (tx) => tx`insert into public.invites (email, role) values ('a@b.c', 'member')`)).rejects.toThrow(/permission denied/);
  });

  it("only admins change roles and invite (Q44)", async () => {
    await expect(as(demo.member, (tx) => tx`select public.set_role(${demo.lead.id}, 'admin')`)).rejects.toThrow(/forbidden/);
    await expect(as(demo.member, (tx) => tx`select public.invite('new@x.test', 'member')`)).rejects.toThrow(/forbidden/);
    const role = await as(demo.admin, async (tx) => {
      await tx`select public.set_role(${demo.member.id}, 'guest')`;
      return (await tx`select role from public.people where id = ${demo.member.id}`)[0].role;
    });
    expect(role).toBe("guest");
  });

  it("lets the Lead (or an admin) make important changes to their client only (Q46)", async () => {
    const acme = await clientId("Acme Co");
    const initech = await clientId("Initech");
    await expect(as(demo.lead, (tx) => tx`select public.set_client_private(${acme}, true)`)).resolves.toBeDefined();
    await expect(as(demo.member, (tx) => tx`select public.set_client_private(${acme}, true)`)).rejects.toThrow(/forbidden/);
    await expect(as(demo.lead, (tx) => tx`select public.set_client_status(${initech}, 'paused')`)).rejects.toThrow(/forbidden/);
    await expect(as(demo.guest, (tx) => tx`select public.set_client_lead(${acme}, ${demo.guest.id})`)).rejects.toThrow(/forbidden/);
    await expect(as(demo.admin, (tx) => tx`select public.set_client_lead(${acme}, ${demo.guest.id})`)).rejects.toThrow(/member or admin/);
    const lead = await as(demo.admin, async (tx) => {
      await tx`select public.set_client_lead(${acme}, ${demo.member.id})`;
      return tx`select person_id from public.client_team where client_id = ${acme} and is_lead`;
    });
    expect(lead.map((r) => r.person_id)).toEqual([demo.member.id]);
  });

  it("lets a new sign-in take up an invite, and refuses people who were not invited", async () => {
    const id = randomUUID();
    const email = `invited-${id.slice(0, 8)}@x.test`;
    const role = await as(null, async (tx) => {
      await tx`insert into auth.users (id, email, aud, role) values (${id}, ${email}, 'authenticated', 'authenticated')`;
      await tx`insert into public.invites (email, role) values (${email}, 'guest')`;
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: id, role: "authenticated", email })}, true)`;
      await tx`set local role authenticated`;
      return (await tx`select role from public.claim_membership('Kim')`)[0].role;
    });
    expect(role).toBe("guest");
    // The first real person in an office of only demo people becomes its owner; after that,
    // nobody gets in without an invite.
    const signIn = (tx: Tx, uid: string, mail: string) => tx`
      select set_config('request.jwt.claims', ${JSON.stringify({ sub: uid, role: "authenticated", email: mail })}, true)`;
    const owner = randomUUID();
    const stranger = randomUUID();
    const outcome = await as(null, async (tx) => {
      await tx`insert into auth.users (id, email, aud, role) values (${owner}, 'owner@x.test', 'authenticated', 'authenticated'),
        (${stranger}, 'nobody@x.test', 'authenticated', 'authenticated')`;
      await signIn(tx, owner, "owner@x.test");
      await tx`set local role authenticated`;
      const first = (await tx`select role, is_owner from public.claim_membership()`)[0];
      await signIn(tx, stranger, "nobody@x.test");
      const second = await tx`select public.claim_membership()`.then(() => "let in", (e: Error) => e.message);
      return { first, second };
    });
    expect(outcome.first).toEqual({ role: "admin", is_owner: true });
    expect(outcome.second).toMatch(/not invited/);
  });
});

describe.skipIf(seeded)("row-level security", () => {
  it.skip("needs the local database: pnpm db:start && pnpm db:reset", () => {});
});
