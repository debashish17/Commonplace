import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_PEOPLE, type DemoEntry, type DemoKey } from "@office/shared";
import { hashEmbedder } from "../ask/embed.js";
import { askOffice } from "../ask/pipeline.js";
import { databaseChat } from "../chat/store.js";
import { DemoCopies } from "../demo/copies.js";
import { FIXTURE } from "../llm/llm.js";
import { loadContext } from "../meetings/store.js";
import { officeOf } from "./offices.js";
import { databaseSsl, personLookup } from "./supabase.js";
import { as, demo, office as home, seeded, sql, type Tx } from "./testDb.js";
import { counts, fillOffice, reads, tables } from "./testOffice.js";

/**
 * Several offices in one database: the team's own, and a copy of the demo for each visitor. Nobody
 * of one reads or changes anything of another, by any table or function there is, and a copy
 * leaves nothing behind. The other office here is a real copy, made as the public demo makes them.
 */
type Office = { office: string; people: Record<DemoKey, string> };
const copies = sql ? new DemoCopies(sql, "a secret for the tests", 1000) : null;
const ours: Office = { office: home, people: Object.fromEntries(Object.entries(demo).map(([key, p]) => [key, p.id])) as Office["people"] };
let copy: Office;
let entry: DemoEntry;

const openCopy = async (): Promise<{ made: Office; entry: DemoEntry }> => {
  const entry = (await copies!.open())!;
  const [me] = await sql!`select id from public.people where email = ${entry.email}`;
  const { office, people } = (await copies!.of(me.id))!;
  return { entry, made: { office, people: Object.fromEntries(people.map((p) => [p.key, p.id])) as Office["people"] } };
};
const end = (office: string) => sql!`update public.offices set ends_at = now() - interval '1 second' where id = ${office}`;

beforeAll(async () => {
  if (seeded) ({ made: copy, entry } = await openCopy());
});
afterAll(async () => {
  if (seeded) {
    await end(copy.office);
    await copies!.sweep();
  }
  await sql?.end();
});

const signIn = async (tx: Tx, id: string) => {
  await tx`reset role`;
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: id, role: "authenticated", amr: [{ method: "otp" }] })}, true)`;
  await tx`set local role authenticated`;
};
const superuser = (tx: Tx) => tx`reset role`;
const undone = new Error("undone");
/** Try something and put it back. */
const trial = async (tx: Tx, run: (s: Tx) => Promise<void>) => tx.savepoint(async (s) => { await run(s); throw undone; }).catch((e: unknown) => { if (e !== undone) throw e; });
const fill = async (tx: Tx, of: Office) => {
  const [acme] = await tx`select id from public.clients where office_id = ${of.office} and name = 'Acme Co'`;
  const rest = await fillOffice(tx, { office: of.office, guest: of.people.guest, member: of.people.member, acme: acme.id });
  const one = async (what: Promise<{ id: string }[]>) => (await what)[0].id;
  return {
    ...rest,
    acme: acme.id as string,
    project: await one(tx`select id from public.projects where client_id = ${acme.id}`),
    task: await one(tx`select t.id from public.tasks t join public.projects p on p.id = t.project_id where p.client_id = ${acme.id} and t.status = 'todo'`),
    change: await one(tx`select c.id from public.changes c join public.clients k on k.id = c.client_id where k.office_id = ${of.office} and c.status = 'pending'`),
  };
};
type Records = Awaited<ReturnType<typeof fill>>;

describe.runIf(seeded)("two offices, table by table", () => {
  it("everybody reads exactly what they would if the other office were not there", async () => {
    await as(null, async (tx) => {
      await fill(tx, ours);
      await fill(tx, copy);
      for (const [mine, other] of [[ours, copy], [copy, ours]]) {
        const before: Record<string, number>[] = [];
        for (const p of DEMO_PEOPLE) {
          await signIn(tx, mine.people[p.key]);
          before.push(await counts(tx));
        }
        await superuser(tx);
        await trial(tx, async (s) => {
          await s`delete from public.offices where id = ${other.office}`;
          for (const [i, p] of DEMO_PEOPLE.entries()) {
            await signIn(s, mine.people[p.key]);
            expect(await counts(s)).toEqual(before[i]);
          }
        });
        expect(before[0]).toMatchObject({ clients: 3, people: 4, offices: 1, "storage.objects": 1 }); // an admin reads their own team's files
      }
    });
  });
});

/** Every function that writes, called with the other office's records and people, and where it takes only a name that both have. */
type Attempt = (tx: Tx, them: Records & Office, mine: Records) => Promise<unknown>;
const attempts: Record<string, Attempt[]> = {
  create_client: [async (tx) => tx`select public.create_client('Newco')`],
  rename_client: [async (tx, them) => tx`select public.rename_client(${them.acme}, 'Taken')`],
  delete_client: [async (tx, them) => tx`select public.delete_client(${them.acme})`, async (tx, _, mine) => tx`select public.delete_client(${mine.acme})`],
  create_project: [async (tx, them) => tx`select public.create_project(${them.acme}, 'Theirs')`],
  set_client_lead: [async (tx, them) => tx`select public.set_client_lead(${them.acme}, ${them.people.member})`],
  set_client_team: [true, false].map((on) => async (tx, them) => tx`select public.set_client_team(${them.acme}, ${them.people[on ? "admin" : "member"]}, ${on})`),
  set_client_private: [async (tx, them) => tx`select public.set_client_private(${them.acme}, true)`],
  set_client_status: [async (tx, them) => tx`select public.set_client_status(${them.acme}, 'closed')`],
  propose_change: [async (tx, them) => tx`select public.propose_change('task', 'update', ${them.task}, '{"status": "done"}'::jsonb, 'Done')`],
  propose_ai_change: [async (tx, them) => tx`select public.propose_ai_change('task', 'update', ${them.task}, '{"status": "done"}'::jsonb, 'Done')`],
  decide_change: [true, false].map((yes) => async (tx, them) => tx`select public.decide_change(${them.change}, ${yes})`),
  assign_topic: [async (tx, them) => tx`select public.assign_topic(${them.topic}, ${them.acme})`, async (tx, them, mine) => tx`select public.assign_topic(${them.topic}, ${mine.acme})`],
  add_brain_line: [async (tx, them) => tx`select public.add_brain_line(${them.page}, 'Hello')`, async (tx, _, mine) => tx`select public.add_brain_line(${mine.page}, 'See [[Outsiders two]]')`],
  edit_brain_line: [async (tx, them) => tx`select public.edit_brain_line(${them.line}, '')`, async (tx, _, mine) => tx`select public.edit_brain_line(${mine.line}, 'See [[Outsiders two]]')`],
  invite: [async (tx, them) => tx`select public.invite(${them.invited}, 'admin')`],
  cancel_invite: [async (tx, them) => tx`select public.cancel_invite(${them.invited})`],
  claim_membership: [async (tx) => tx`select public.claim_membership('Somebody')`],
  set_my_name: [async (tx) => tx`select public.set_my_name('Somebody')`],
  set_role: [async (tx, them) => tx`select public.set_role(${them.people.member}, 'guest')`, async (tx, them) => tx`select public.set_role(${them.people.guest}, 'admin')`],
  remove_person: [async (tx, them) => tx`select public.remove_person(${them.people.member})`],
  assign_room: [
    async (tx, them) => tx`select public.assign_room('acme_room', ${them.acme})`,
    async (tx, _, mine) => tx`select public.assign_room('project_room', ${mine.acme})`,
    async (tx) => tx`select public.assign_room('acme_room')`,
  ],
  set_guest_room: [true, false].map((on) => async (tx, them) => tx`select public.set_guest_room(${them.people.guest}, ${on ? "project_room" : "acme_room"}, ${on})`),
  // M12: no ids to give; it is the caller's own office or none.
  set_connectors: [true, false].map((on) => async (tx) => tx`select public.set_connectors(${on})`),
};

/** Every row there is but one office's own, as one number. */
async function without(tx: Tx, office: string): Promise<string> {
  const hash = createHash("sha256");
  await trial(tx, async (s) => {
    await superuser(s);
    await s`delete from public.offices where id = ${office}`;
    for (const table of await tables(s)) hash.update(JSON.stringify(await s`select t::text as row from ${s(table)} t order by 1`));
  });
  return hash.digest("hex");
}

describe.runIf(seeded)("two offices, function by function", () => {
  it("has an attempt for each function a signed-in person can call", async () => {
    const all = await sql!`
      select distinct p.proname as name from pg_proc p
      where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.provolatile = 'v' and p.prorettype <> 'trigger'::regtype
        and has_function_privilege('authenticated', p.oid, 'execute')`;
    expect(Object.keys(attempts).sort()).toEqual(all.map((f) => f.name as string).sort());
  });

  it("an admin of one changes nothing in the other, whatever they call with its ids", async () => {
    await as(null, async (tx) => {
      const records = new Map([[ours, await fill(tx, ours)], [copy, await fill(tx, copy)]]);
      for (const [mine, other] of [[ours, copy], [copy, ours]]) {
        const before = await without(tx, mine.office);
        for (const [name, calls] of Object.entries(attempts)) for (const [i, attempt] of calls.entries()) {
          await trial(tx, async (s) => {
            await signIn(s, mine.people.admin);
            await s.savepoint((t) => attempt(t, { ...records.get(other)!, ...other }, records.get(mine)!)).catch(() => undefined);
            expect([name, i, await without(s, mine.office)]).toEqual([name, i, before]);
          });
        }
      }
    });
  }, 60_000);

  it("nothing of one office can be tied to somebody or something of the other", async () => {
    await as(null, async (tx) => {
      const [mine, theirs] = [await fill(tx, copy), await fill(tx, ours)];
      await signIn(tx, copy.people.admin);
      const refused = async (what: string, run: (s: Tx) => Promise<unknown>) => expect([what, await tx.savepoint(run).then(() => "allowed", () => "refused")]).toEqual([what, "refused"]);
      await refused("a lead", (s) => s`select public.set_client_lead(${mine.acme}, ${ours.people.member})`);
      await refused("a team", (s) => s`select public.set_client_team(${mine.acme}, ${ours.people.member}, true)`);
      await refused("a task's owner", (s) => s`select public.propose_change('task', 'update', ${mine.task}, ${s.json({ owner_id: ours.people.member })}, 'Theirs')`);
      await refused("a task's project", (s) => s`select public.propose_change('task', 'create', null, ${s.json({ project_id: theirs.project, title: "Mine" })}, 'Theirs')`);
      await refused("a promise's client", (s) => s`select public.propose_change('promise', 'create', null, ${s.json({ client_id: theirs.acme, text: "Mine" })}, 'Theirs')`);
      await refused("a room's client", (s) => s`select public.assign_room('meeting_room', ${theirs.acme})`);
      await refused("a topic's client", (s) => s`select public.assign_topic(${mine.topic}, ${theirs.acme})`);
    });
  });
});

describe.runIf(seeded)("two offices, on the server's own connection", () => {
  const deps = () => ({ sql: sql!, llm: FIXTURE, embedder: hashEmbedder() });

  it("asks, finds and answers within one office", async () => {
    const clientsOf = async (office: string) => (await sql!`select id from public.clients where office_id = ${office}`).map((c) => c.id as string);
    for (const [mine, other] of [[ours, copy], [copy, ours]]) {
      const out = await askOffice(deps(), mine.people.admin, "When does Acme go live?");
      const [{ due }] = await sql!`
        select to_char(m.due_date, 'FMDD Mon YYYY') as due from public.milestones m join public.projects p on p.id = m.project_id join public.clients c on c.id = p.client_id
        where c.office_id = ${mine.office} and m.name = 'Go-live'`;
      expect(out.claims.map((c) => c.text).join(" ")).toContain(due);
      const theirs = await clientsOf(other.office);
      expect(out.sources.length > 0 && out.sources.every((s) => s.clientId !== null && !theirs.includes(s.clientId))).toBe(true);
    }
  });

  it("writes a meeting's notes with one office's clients and people", async () => {
    const [here, there] = [await loadContext(sql!, home, "2026-12-24", [ours.people.admin]), await loadContext(sql!, copy.office, "2026-12-24", [copy.people.admin])];
    expect([here.clients.length, there.clients.length]).toEqual([3, 3]);
    const ids = new Set(here.clients.map((c) => c.id));
    expect(there.clients.some((c) => ids.has(c.id))).toBe(false);
    expect(there.people.map((p) => p.id).sort()).toEqual([copy.people.admin, copy.people.lead, copy.people.member].sort());
    // Somebody of the other office in the list of who was there opens no private client.
    expect((await loadContext(sql!, home, "2026-12-24", [copy.people.admin])).clients.map((c) => c.name)).not.toContain("Globex");
  });

  it("keeps each office's chat to itself, though their channels have the same names", async () => {
    await as(null, async (tx) => {
      const [here, there] = [databaseChat(tx as never, home), databaseChat(tx as never, copy.office)];
      const before = (await there.history("office", copy.people.admin)).length;
      await here.add({ id: crypto.randomUUID(), channel: "office", fromUserId: ours.people.lead, fromName: "Theo Grant", text: "only for us", at: Date.now() });
      expect((await here.history("office", ours.people.admin)).map((m) => m.text)).toContain("only for us");
      expect(await there.history("office", copy.people.admin)).toHaveLength(before);
    });
  });
});

describe.runIf(seeded)("a visitor's copy", () => {
  it("lets its accounts sign in, as the four people they are", async () => {
    const client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await client.auth.signInWithPassword(entry);
    expect(error).toBeNull();
    expect(data.user!.id).toBe(copy.people.admin);
    expect((await client.from("clients").select("name").order("name")).data).toEqual([{ name: "Acme Co" }, { name: "Globex" }, { name: "Initech" }]);
    expect(await personLookup(sql!)(copy.people.guest)).toMatchObject({ office: copy.office, role: "guest", guestRooms: ["acme_room"] });
  });

  it("opens to a friend by its code, as somebody in it", async () => {
    const [{ join_code: code }] = await sql!`select join_code from public.offices where id = ${copy.office}`;
    const found = (await copies!.byCode(code))!;
    expect(found.office).toBe(copy.office);
    expect(copies!.enterAs(found, "lead")!.email).toMatch(/^lead\..+@demo\.commonplace\.test$/);
    expect(await copies!.byCode("a".repeat(16))).toBeNull();
    expect(await copies!.of(ours.people.admin)).toBeNull(); // the team's own office is nobody's copy
  });

  it("takes no invites by email and no files", async () => {
    await as(null, async (tx) => {
      const upload = (of: Office) => tx.savepoint((s) => s`insert into storage.objects (bucket_id, name, owner) values ('documents', ${`${of.people.admin}/a.txt`}, ${of.people.admin})`).then(() => "kept", () => "refused");
      await signIn(tx, copy.people.admin);
      await expect(tx.savepoint((s) => s`select public.invite('kim@somewhere.test', 'member')`)).rejects.toThrow(/no invites by email/);
      expect(await upload(copy)).toBe("refused");
      await signIn(tx, ours.people.admin);
      expect(await upload(ours)).toBe("kept");
    });
  });

  it("lasts longer once somebody is in, waits for them to come back, and is as many as there may be", async () => {
    const minutes = async () => (await sql!`select round(extract(epoch from ends_at - now()) / 60)::int as n from public.offices where id = ${copy.office}`)[0].n;
    expect(await minutes()).toBe(20);
    await copies!.entered(copy.office);
    expect(await minutes()).toBe(60);
    await copies!.left(copy.office);
    expect(await minutes()).toBe(20);
    expect(await new DemoCopies(sql!, "x", 1).open()).toBeNull();
  });

  it("is over when its time is: nobody in it reads anything, and it leaves nothing behind", async () => {
    const all = async () => {
      const out: Record<string, number> = {};
      await as(null, async (tx) => {
        Object.assign(out, await counts(tx), { accounts: (await tx`select 1 from auth.users`).length });
      });
      return out;
    };
    const before = await all();
    const { made } = await openCopy();
    await sql!`insert into public.ai_usage (person_id, office_id, feature, model, outcome) values (${made.people.admin}, ${made.office}, 'ask', 'test', 'model')`;
    await as({ id: made.people.admin }, (tx) => tx`select public.remove_person(${made.people.member})`.then(() => undefined));
    await end(made.office);
    await as(null, async (tx) => {
      for (const id of Object.values(made.people)) {
        await signIn(tx, id);
        expect(await reads(tx)).toEqual([]);
        await expect(tx.savepoint((s) => s`select public.claim_membership()`)).rejects.toThrow(/has ended/);
      }
    });
    expect([await officeOf(sql!, made.people.admin), await personLookup(sql!)(made.people.admin)]).toEqual([null, null]);
    expect(await copies!.sweep()).toBe(1);
    // What the AI was used for stays counted: the demos share one daily allowance.
    expect(await all()).toEqual({ ...before, ai_usage: before.ai_usage + 1 });
    await sql!`delete from public.ai_usage where office_id is null and model = 'test'`;
  });
});

describe("the database's address", () => {
  it("is spoken to encrypted, unless it is this machine or says otherwise", () => {
    expect(databaseSsl("postgresql://postgres:postgres@127.0.0.1:54322/postgres")).toBeUndefined();
    expect(databaseSsl("postgresql://postgres.abc:pw@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres")).toBe("require");
    expect(databaseSsl("postgresql://postgres:pw@db.example.com/postgres?sslmode=verify-full")).toBeUndefined();
  });
  it("is not quoted when it cannot be read: it holds the password", () => {
    expect(() => databaseSsl("postgresql://postgres:s3cr#t/x@db.example.com/postgres")).toThrow(/special characters/);
    expect(() => databaseSsl("postgresql://postgres:s3cr#t/x@db.example.com/postgres")).not.toThrow(/s3cr/);
  });
});

describe.skipIf(seeded)("offices", () => {
  it.skip("needs the local database: pnpm db:start && pnpm db:reset", () => {});
});
