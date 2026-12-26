import { afterAll, describe, expect, it } from "vitest";
import { ROOM_ZONES } from "@office/shared";
import { as, clientId, demo, office, seeded, sql, type Tx } from "./testDb.js";

/**
 * Every database function that writes, called by somebody who may (docs/rethink/REVIEW.md, R25).
 * The other tests ask mostly who is refused; that is how inviting people could be broken from the
 * day it was written. The list comes from the database, so a new function needs a case here.
 */
afterAll(async () => {
  await sql?.end();
});

const signIn = async (tx: Tx, claims: { id: string; email?: string }, extra: Record<string, unknown> = {}) => {
  await tx`reset role`;
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: claims.id, role: "authenticated", email: claims.email ?? "", ...extra })}, true)`;
  await tx`set local role authenticated`;
};
const superuser = (tx: Tx) => tx`reset role`;
const zone = ROOM_ZONES.find((z) => !["acme_room", "project_room"].includes(z.id))!.id; // the seed uses those two
const page = async (tx: Tx): Promise<string> => (await tx`insert into public.brain_pages (office_id, key, kind, title, client_id) values (${office}, 'functions', 'client', 'A page', ${await clientId("Acme Co")}) returning id`)[0].id;
const redirect = async (tx: Tx) => (await tx`select id, status from public.tasks where title = 'Fix the checkout redirect'`)[0];

const works: Record<string, (tx: Tx, acme: string) => Promise<void>> = {
  // Clients
  create_client: async (tx) => {
    await signIn(tx, demo.admin);
    const [{ id }] = await tx`select public.create_client(' Newco ', true) as id`;
    expect((await tx`select name, is_private from public.clients where id = ${id}`)[0]).toEqual({ name: "Newco", is_private: true });
  },
  rename_client: async (tx, acme) => {
    await signIn(tx, demo.lead);
    await tx`select public.rename_client(${acme}, 'Acme Group')`;
    expect((await tx`select name from public.clients where id = ${acme}`)[0].name).toBe("Acme Group");
  },
  delete_client: async (tx, acme) => {
    await signIn(tx, demo.admin);
    await tx`select public.delete_client(${acme})`;
    expect(await tx`select 1 from public.clients where id = ${acme}`).toHaveLength(0);
  },
  create_project: async (tx, acme) => {
    await signIn(tx, demo.lead);
    const [{ id }] = await tx`select public.create_project(${acme}, 'Shop app') as id`;
    expect((await tx`select name from public.projects where id = ${id}`)[0].name).toBe("Shop app");
  },
  set_client_lead: async (tx, acme) => {
    await signIn(tx, demo.admin);
    await tx`select public.set_client_lead(${acme}, ${demo.member.id})`;
    expect((await tx`select person_id from public.client_team where client_id = ${acme} and is_lead`).map((r) => r.person_id)).toEqual([demo.member.id]);
  },
  set_client_team: async (tx, acme) => {
    const on = async () => (await tx`select 1 from public.client_team where client_id = ${acme} and person_id = ${demo.member.id}`).length;
    await signIn(tx, demo.lead);
    await tx`select public.set_client_team(${acme}, ${demo.member.id}, false)`;
    expect(await on()).toBe(0);
    await tx`select public.set_client_team(${acme}, ${demo.member.id}, true)`;
    expect(await on()).toBe(1);
  },
  set_client_private: async (tx, acme) => {
    await signIn(tx, demo.lead);
    await tx`select public.set_client_private(${acme}, true)`;
    expect((await tx`select is_private from public.clients where id = ${acme}`)[0].is_private).toBe(true);
  },
  set_client_status: async (tx, acme) => {
    await signIn(tx, demo.lead);
    await tx`select public.set_client_status(${acme}, 'paused')`;
    expect((await tx`select status from public.clients where id = ${acme}`)[0].status).toBe("paused");
  },
  // Changes
  propose_change: async (tx) => {
    await signIn(tx, demo.member);
    const task = await redirect(tx);
    await tx`select public.propose_change('task', 'update', ${task.id}, '{"status": "in_progress"}'::jsonb, 'Redirect: in progress')`;
    expect((await redirect(tx)).status).toBe("in_progress"); // everyday: saved at once
  },
  propose_ai_change: async (tx) => {
    await signIn(tx, demo.lead);
    const task = await redirect(tx);
    const [change] = await tx`select status, source from public.propose_ai_change('task', 'update', ${task.id}, '{"status": "done"}'::jsonb, 'Redirect: done')`;
    expect([change, (await redirect(tx)).status]).toEqual([{ status: "pending", source: "ai" }, "blocked"]);
  },
  decide_change: async (tx, acme) => {
    await signIn(tx, demo.lead);
    const [change] = await tx`select id from public.changes where client_id = ${acme} and summary = 'Move Go-live to 5 Feb'`;
    await tx`select public.decide_change(${change.id}, true, '{"due_date": "2027-02-08"}'::jsonb, 'Go-live: 8 Feb')`;
    expect((await tx`select due_date::text from public.milestones where name = 'Go-live'`)[0].due_date).toBe("2027-02-08");
  },
  assign_topic: async (tx, acme) => {
    const [m] = await tx`insert into public.meetings (office_id, call_id, started_at, attendees) values (${office}, 'functions', now(), ${[demo.lead.id]}::uuid[]) returning id`;
    const [topic] = await tx`insert into public.meeting_topics (meeting_id, title, summary) values (${m.id}, 'A topic', 'Something was said.') returning id`;
    await signIn(tx, demo.lead);
    await tx`select public.assign_topic(${topic.id}, ${acme})`;
    expect((await tx`select client_id from public.meeting_topics where id = ${topic.id}`)[0].client_id).toBe(acme);
  },
  // The brain
  add_brain_line: async (tx) => {
    const id = await page(tx);
    await signIn(tx, demo.member);
    await tx`select public.add_brain_line(${id}, 'They like short emails')`;
    expect((await tx`select text, author from public.brain_lines where page_id = ${id}`)[0]).toEqual({ text: "They like short emails", author: "person" });
  },
  edit_brain_line: async (tx) => {
    const id = await page(tx);
    const [line] = await tx`insert into public.brain_lines (page_id, text, source_kind, client_id) values (${id}, 'Old', 'record', ${await clientId("Acme Co")}) returning id`;
    await signIn(tx, demo.member);
    await tx`select public.edit_brain_line(${line.id}, 'New')`;
    expect((await tx`select text from public.brain_lines where id = ${line.id}`)[0].text).toBe("New");
  },
  // People and rooms
  invite: async (tx) => {
    await signIn(tx, demo.admin);
    await tx`select public.invite(' Kim@Functions.test ', 'member')`;
    await tx`select public.invite('kim@functions.test', 'guest')`; // asked again: the role follows
    expect([...(await tx`select email, role from public.invites where email like '%functions.test'`)]).toEqual([{ email: "kim@functions.test", role: "guest" }]);
    await expect(tx.savepoint((s) => s`select public.invite('not an address', 'member')`)).rejects.toThrow(/not an email address/);
    await expect(tx.savepoint((s) => s`select public.invite(${demo.member.email.toUpperCase()}, 'member')`)).rejects.toThrow(/already in this office/);
  },
  cancel_invite: async (tx) => {
    await signIn(tx, demo.admin);
    await tx`select public.invite('kim@functions.test', 'member')`;
    await tx`select public.cancel_invite('Kim@functions.test')`;
    expect(await tx`select 1 from public.invites where email = 'kim@functions.test'`).toHaveLength(0);
  },
  claim_membership: async (tx) => {
    const [{ id }] = await tx`insert into auth.users (id, email) values (gen_random_uuid(), 'kim@functions.test') returning id`;
    await signIn(tx, demo.admin);
    await tx`select public.invite('kim@functions.test', 'member')`;
    await signIn(tx, { id, email: "kim@functions.test" }, { amr: [{ method: "otp", timestamp: 1 }] });
    expect((await tx`select name, role from public.claim_membership('Kim')`)[0]).toEqual({ name: "Kim", role: "member" });
  },
  set_my_name: async (tx) => {
    await signIn(tx, demo.guest);
    await tx`select public.set_my_name(' Alexandra ')`;
    expect((await tx`select name from public.people where id = ${demo.guest.id}`)[0].name).toBe("Alexandra");
  },
  set_role: async (tx) => {
    await signIn(tx, demo.admin);
    await tx`select public.set_role(${demo.member.id}, 'admin')`;
    expect((await tx`select role from public.people where id = ${demo.member.id}`)[0].role).toBe("admin");
  },
  remove_person: async (tx) => {
    await signIn(tx, demo.admin);
    await tx`select public.remove_person(${demo.member.id})`;
    expect(await tx`select 1 from public.people where id = ${demo.member.id}`).toHaveLength(0);
  },
  assign_room: async (tx, acme) => {
    await signIn(tx, demo.admin);
    await tx`select public.assign_room(${zone}, ${acme})`;
    expect((await tx`select client_id from public.room_records where zone_id = ${zone}`)[0].client_id).toBe(acme);
    await tx`select public.assign_room(${zone})`;
    expect(await tx`select 1 from public.room_records where zone_id = ${zone}`).toHaveLength(0);
  },
  set_guest_room: async (tx) => {
    const rooms = async () => (await tx`select zone_id from public.guest_rooms where person_id = ${demo.guest.id} order by zone_id`).map((r) => r.zone_id as string);
    await signIn(tx, demo.admin);
    await tx`select public.set_guest_room(${demo.guest.id}, ${zone}, true)`;
    expect(await rooms()).toContain(zone);
    await tx`select public.set_guest_room(${demo.guest.id}, ${zone}, false)`;
    expect(await rooms()).not.toContain(zone);
  },
  // M12
  set_connectors: async (tx) => {
    const on = async () => (await tx`select connectors from public.office_settings where office_id = ${office}`)[0].connectors as boolean;
    await signIn(tx, demo.admin);
    await tx`select public.set_connectors(true)`;
    expect(await on()).toBe(true);
    // An admin through a connector is no admin, and cannot let connectors in or keep them there.
    await signIn(tx, demo.admin, { client_id: "a-connector" });
    expect(await tx.savepoint((s) => s`select public.set_connectors(false)`).then(() => "done", (e: { code?: string }) => e.code)).toBe("42501");
    await signIn(tx, demo.admin);
    await tx`select public.set_connectors(false)`;
    expect(await on()).toBe(false);
  },
};

describe.runIf(seeded)("every function that writes, for somebody who may (R25)", () => {
  it.each(Object.keys(works))("%s", async (name) => {
    const acme = await clientId("Acme Co");
    await as(null, async (tx) => { await works[name](tx, acme); await superuser(tx); });
  });

  it("has a case for each function a signed-in person can call", async () => {
    const all = await sql!`
      select distinct p.proname as name from pg_proc p
      where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.provolatile = 'v' and p.prorettype <> 'trigger'::regtype
        and has_function_privilege('authenticated', p.oid, 'execute')`;
    expect(Object.keys(works).sort()).toEqual(all.map((f) => f.name as string).sort());
  });
});
