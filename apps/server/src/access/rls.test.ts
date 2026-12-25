import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { as, clientId, demo, office, seeded, sql, type Tx } from "./testDb.js";

/** Row-level security for people, clients and teams (M3). Skipped without the local database. */

/** Signed in through an emailed link, which is what joining takes (REVIEW.md S12). */
const BY_LINK = [{ method: "otp", timestamp: 1 }];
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
    await expect(as(demo.admin, (tx) => tx`insert into public.invites (office_id, email, role) values (${office}, 'a@b.c', 'member')`)).rejects.toThrow(/permission denied/);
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
      await tx`insert into public.invites (office_id, email, role) values (${office}, ${email}, 'guest')`;
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: id, role: "authenticated", email, amr: BY_LINK })}, true)`;
      await tx`set local role authenticated`;
      return (await tx`select role from public.claim_membership('Kim')`)[0].role;
    });
    expect(role).toBe("guest");
    // The first real person in an office of only demo people becomes its owner; after that,
    // nobody gets in without an invite.
    const signIn = (tx: Tx, uid: string, mail: string) => tx`
      select set_config('request.jwt.claims', ${JSON.stringify({ sub: uid, role: "authenticated", email: mail, amr: BY_LINK })}, true)`;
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

  it("S17: takes joins in turn: a link the browser reports twice is one person, not a refusal", async () => {
    // Two connections at once, so this one is really saved, and taken away again.
    const id = randomUUID();
    const email = `twice-${id.slice(0, 8)}@x.test`;
    await sql!`insert into auth.users (id, email, aud, role) values (${id}, ${email}, 'authenticated', 'authenticated')`;
    await sql!`insert into public.invites (office_id, email, role) values (${office}, ${email}, 'guest')`;
    const claim = () => sql!.begin(async (tx) => {
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: id, role: "authenticated", email, amr: BY_LINK })}, true)`;
      await tx`set local role authenticated`;
      const [me] = await tx`select id, role from public.claim_membership('Kim')`;
      await tx`select pg_sleep(0.2)`; // the other one asks meanwhile
      return { ...me };
    });
    try {
      expect(await Promise.all([claim(), claim()])).toEqual([{ id, role: "guest" }, { id, role: "guest" }]);
    } finally {
      await sql!`delete from auth.users where id = ${id}`;
      await sql!`delete from public.invites where email = ${email}`;
    }
  });
});

describe.skipIf(seeded)("row-level security", () => {
  it.skip("needs the local database: pnpm db:start && pnpm db:reset", () => {});
});
