import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { databaseChat } from "../chat/store.js";
import { as, clientId, demo, office, seeded, sql, type Tx } from "./testDb.js";

/**
 * Holes found in the independent review (docs/rethink/REVIEW.md), one test each, against the
 * seeded demo office. Theo leads Acme; Priya is on Acme and Initech; Globex is private to Maya.
 */
afterAll(async () => {
  await sql?.end();
});

const become = async (tx: Tx, key: string, extra: Record<string, unknown> = {}) => {
  await tx`reset role`;
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: demo[key].id, role: "authenticated", ...extra })}, true)`;
  await tx`set local role authenticated`;
};
const superuser = (tx: Tx) => tx`reset role`;
const projectOf = async (client: string) => (await sql!`select id from public.projects where client_id = ${client}`)[0].id as string;
const json = (v: unknown) => v as never;

describe.runIf(seeded)("review: changes stay inside what you may see", () => {
  it("S1: a new record cannot borrow another record's id to land in a hidden client", async () => {
    const [globex, acme] = [await clientId("Globex"), await clientId("Acme Co")];
    const hidden = await projectOf(globex);
    const [task] = await sql!`select t.id from public.tasks t join public.projects p on p.id = t.project_id where p.client_id = ${acme} limit 1`;
    const [promise] = await sql!`select id from public.promises where client_id = ${acme} limit 1`;
    for (const propose of ["propose_change", "propose_ai_change"]) {
      await expect(as(demo.member, (tx) => tx`select public.${tx(propose)}('task', 'create', ${task.id}, ${json({ project_id: hidden, title: "planted" })}::jsonb, 'x')`)).rejects.toThrow(/no id yet|forbidden/);
      await expect(as(demo.member, (tx) => tx`select public.${tx(propose)}('promise', 'create', ${promise.id}, ${json({ client_id: globex, text: "planted" })}::jsonb, 'x')`)).rejects.toThrow(/no id yet|forbidden/);
    }
  });

  it("R18: a record cannot be moved to another project or client by an update", async () => {
    const [task] = await sql!`select t.id from public.tasks t join public.projects p on p.id = t.project_id where p.name = 'Website relaunch' and p.client_id in (select id from public.clients where office_id = ${office}) limit 1`;
    const other = await projectOf(await clientId("Initech"));
    await expect(as(demo.lead, (tx) => tx`select public.propose_change('task', 'update', ${task.id}, ${json({ project_id: other })}::jsonb, 'x')`)).rejects.toThrow(/stays with/);
  });

  it("S4: a private project's timeline, changes and tasks are closed to the rest of the client's team", async () => {
    const acme = await clientId("Acme Co");
    await as(null, async (tx) => {
      const [p] = await tx`insert into public.projects (client_id, name, is_private) values (${acme}, 'Secret acquisition', true) returning id`;
      const [t] = await tx`insert into public.tasks (project_id, title) values (${p.id}, 'Draft the offer letter') returning id`;
      await tx`insert into public.timeline (client_id, project_id, kind, text) values (${acme}, ${p.id}, 'change', 'Offer letter goes to the board')`;
      const [c] = await tx`insert into public.changes (client_id, target, action, target_id, fields, before, kind, summary)
        values (${acme}, 'task', 'update', ${t.id}, '{"status":"done"}', public.row_of('task', ${t.id}), 'everyday', 'Offer letter: done') returning id`;
      await become(tx, "member");
      expect(await tx`select 1 from public.timeline where project_id = ${p.id}`).toHaveLength(0);
      expect(await tx`select 1 from public.changes where id = ${c.id}`).toHaveLength(0);
      await expect(tx.savepoint((s) => s`select public.propose_change('task', 'update', ${t.id}, '{"status":"blocked"}'::jsonb, 'x')`)).rejects.toThrow(/forbidden/);
      await expect(tx.savepoint((s) => s`select public.decide_change(${c.id}, true)`)).rejects.toThrow(/forbidden/);
      await become(tx, "lead"); // the client's Lead sees its private projects
      expect(await tx`select 1 from public.changes where id = ${c.id}`).toHaveLength(1);
    });
  });
});

describe.runIf(seeded)("review: mixed meetings", () => {
  const meeting = async (tx: Tx, attendees: string[], topics: (string | null)[]) => {
    const [m] = await tx`insert into public.meetings (office_id, call_id, started_at, attendees) values (${office}, 'review', now(), ${attendees}::uuid[]) returning id`;
    await tx`insert into public.meeting_summaries (meeting_id, text) values (${m.id}, 'Acme is fine. Globex may cancel.')`;
    await tx`insert into public.meeting_transcripts (meeting_id, lines) values (${m.id}, '[]')`;
    for (const c of topics) await tx`insert into public.meeting_topics (meeting_id, client_id, title, summary) values (${m.id}, ${c}, 'T', 's')`;
    return m.id as string;
  };
  const sees = async (tx: Tx, id: string) => ({
    listed: (await tx`select 1 from public.meetings where id = ${id}`).length,
    topics: (await tx`select 1 from public.meeting_topics where meeting_id = ${id}`).length,
    summary: (await tx`select 1 from public.meeting_summaries where meeting_id = ${id}`).length,
    transcript: (await tx`select 1 from public.meeting_transcripts where meeting_id = ${id}`).length,
  });

  it("S5: the whole summary and transcript need every client in it; your client's topic does not", async () => {
    const [globex, acme] = [await clientId("Globex"), await clientId("Acme Co")];
    await as(null, async (tx) => {
      const mixed = await meeting(tx, [demo.admin.id], [acme, globex]);
      const plain = await meeting(tx, [demo.admin.id], [acme]);
      await become(tx, "lead"); // leads Acme, did not attend, may not see Globex
      expect(await sees(tx, mixed)).toEqual({ listed: 1, topics: 1, summary: 0, transcript: 0 });
      expect(await sees(tx, plain)).toEqual({ listed: 1, topics: 1, summary: 1, transcript: 1 });
      await become(tx, "member"); // on Acme's team, not its Lead
      expect(await sees(tx, plain)).toEqual({ listed: 1, topics: 1, summary: 1, transcript: 0 });
    });
  });

  it("S16: a topic nobody placed yet is for the people who were there, and admins", async () => {
    await as(null, async (tx) => {
      const id = await meeting(tx, [demo.lead.id], [null]);
      const [topic] = await tx`select id from public.meeting_topics where meeting_id = ${id}`;
      const acme = (await tx`select id from public.clients where name = 'Acme Co' and office_id = ${office}`)[0].id;
      await become(tx, "member");
      expect((await sees(tx, id)).topics).toBe(0);
      await expect(tx.savepoint((s) => s`select public.assign_topic(${topic.id}, ${acme})`)).rejects.toThrow(/forbidden/);
      await become(tx, "lead");
      expect((await sees(tx, id)).topics).toBe(1);
      await tx`select public.assign_topic(${topic.id}, ${acme})`;
    });
  });

  it("R9: placing a topic skips a proposal that names no real record", async () => {
    await as(null, async (tx) => {
      const id = await meeting(tx, [demo.lead.id], []);
      const proposals = [{ target: "task", action: "update", targetId: "task-12", fields: { status: "done" }, summary: "Done" }, { target: "promise", action: "create", targetId: null, fields: { text: "Send the report" }, summary: "Promise: send the report" }];
      const [topic] = await tx`insert into public.meeting_topics (meeting_id, title, summary, proposals) values (${id}, 'b', 's', ${json(proposals)}::jsonb) returning id`;
      const acme = (await tx`select id from public.clients where name = 'Acme Co' and office_id = ${office}`)[0].id;
      await become(tx, "lead");
      await tx`select public.assign_topic(${topic.id}, ${acme})`;
      expect((await tx`select summary from public.changes where meeting_id = ${id}`).map((r) => r.summary)).toEqual(["Promise: send the report"]);
    });
  });
});

describe.runIf(seeded)("review: search sees what the records allow (R2)", () => {
  it("collects what you may see once, and it is the same as asking for every text", async () => {
    await as(null, async (tx) => {
      const [acme, globex] = [await clientId("Acme Co"), await clientId("Globex")];
      // A private project of Acme: Theo leads Acme, Priya is on its team, Maya is an admin.
      const [secret] = await tx`insert into public.projects (client_id, name, is_private) values (${acme}, 'Secret', true) returning id`;
      const meeting = async (people: string[], clients: (string | null)[]) => {
        const [m] = await tx`insert into public.meetings (office_id, call_id, started_at, attendees) values (${office}, gen_random_uuid()::text, now(), ${people}::uuid[]) returning id`;
        for (const c of clients) await tx`insert into public.meeting_topics (meeting_id, title, summary, client_id) values (${m.id}, 't', 's', ${c})`;
        return m.id as string;
      };
      const meetings = [await meeting([demo.member.id], [acme]), await meeting([demo.admin.id], [acme, globex]), await meeting([demo.lead.id], [null])];
      // One text of every shape: with a project, a client, only a meeting, and none of them.
      const doc = (kind: string, client: string | null, project: string | null, m: string | null) => tx`
        insert into public.search_docs (office_id, kind, ref_id, part, client_id, project_id, meeting_id, title, body, hash) values (${office}, ${kind}, gen_random_uuid(), 0, ${client}, ${project}, ${m}, 'sees once', 'x', 'x')`;
      for (const c of [acme, globex]) await doc("client", c, null, null);
      for (const p of await tx`select id, client_id from public.projects`) await doc("task", p.client_id, p.id, null);
      for (const m of meetings) await doc("topic", null, null, m);
      await doc("brain", null, null, null);
      await doc("document", null, null, null);
      await doc("topic", null, null, null); // belongs to nothing: nobody's

      const all = [...(await tx`select id, kind, client_id, project_id, meeting_id from public.search_docs`)];
      const counts: Record<string, number> = {};
      for (const who of ["admin", "lead", "member", "guest"]) {
        await become(tx, who);
        const seen = (await tx`select id from public.search_docs`).map((r) => r.id as string).sort();
        const allowed: string[] = [];
        for (const d of all) {
          const [{ yes }] = await tx`select case
            when ${d.project_id}::uuid is not null then public.can_see_project(${d.project_id}::uuid)
            when ${d.client_id}::uuid is not null then public.can_see_client(${d.client_id}::uuid)
            when ${d.meeting_id}::uuid is not null then public.can_see_meeting(${d.meeting_id}::uuid)
            when ${d.kind} in ('brain', 'document') then public.my_role() in ('admin', 'member')
            else false end as yes`;
          if (yes) allowed.push(d.id as string);
        }
        expect(seen, who).toEqual(allowed.sort());
        counts[who] = (await tx`select 1 from public.search_docs where title = 'sees once'`).length;
        expect((await tx`select 1 from public.search_docs where project_id = ${secret.id}`).length, `${who}: the private project`).toBe(who === "admin" || who === "lead" ? 1 : 0);
      }
      expect(counts.guest).toBe(0);
      expect(counts.admin).toBeGreaterThan(counts.lead);
      expect(counts.lead).toBeGreaterThan(counts.member);
    });
  });
});

describe.runIf(seeded)("review: guests, and people who have left", () => {
  const reads = async (tx: Tx, id: string) => ({
    meeting: (await tx`select 1 from public.meetings where id = ${id}`).length,
    notes: (await tx`select 1 from public.meeting_summaries where meeting_id = ${id}`).length,
    topics: (await tx`select 1 from public.meeting_topics where meeting_id = ${id}`).length,
    transcript: (await tx`select 1 from public.meeting_transcripts where meeting_id = ${id}`).length,
  });
  const held = async (tx: Tx, ...who: string[]) => {
    const [m] = await tx`insert into public.meetings (office_id, call_id, started_at, attendees) values (${office}, 'review', now(), ${who.map((w) => demo[w].id)}::uuid[]) returning id`;
    await tx`insert into public.meeting_summaries (meeting_id, text) values (${m.id}, 'Go-live may slip.')`;
    await tx`insert into public.meeting_transcripts (meeting_id, lines) values (${m.id}, '[]')`;
    await tx`insert into public.meeting_topics (meeting_id, client_id, title, summary) values (${m.id}, ${await clientId("Acme Co")}, 'T', 's')`;
    return m.id as string;
  };

  it("S18: a guest reads neither the notes nor the transcript of a meeting they were in (Q49)", async () => {
    await as(null, async (tx) => {
      const id = await held(tx, "guest", "member");
      await become(tx, "guest");
      expect(await reads(tx, id)).toEqual({ meeting: 0, notes: 0, topics: 0, transcript: 0 });
      await become(tx, "member"); // on the team and there: every word
      expect(await reads(tx, id)).toEqual({ meeting: 1, notes: 1, topics: 1, transcript: 1 });
    });
  });

  it("S19: somebody removed reads nothing more, though their sign-in still works", async () => {
    await as(null, async (tx) => {
      const id = await held(tx, "member", "lead");
      await tx`insert into storage.objects (bucket_id, name, owner) values ('documents', ${`${demo.member.id}/review.txt`}, ${demo.member.id})`;
      const files = () => tx`select 1 from storage.objects where name = ${`${demo.member.id}/review.txt`}`;
      await become(tx, "member");
      expect(await reads(tx, id)).toEqual({ meeting: 1, notes: 1, topics: 1, transcript: 1 });
      expect(await files()).toHaveLength(1);
      await become(tx, "admin");
      await tx`select public.remove_person(${demo.member.id})`;
      await become(tx, "member");
      expect(await reads(tx, id)).toEqual({ meeting: 0, notes: 0, topics: 0, transcript: 0 });
      expect(await files()).toHaveLength(0);
    });
  });

  it("S20: a guest reads a room's chat from when they were given the room", async () => {
    await as(null, async (tx) => {
      const chat = databaseChat(tx as unknown as postgres.Sql, office);
      const say = (text: string, at: number) => chat.add({ id: randomUUID(), channel: "room:acme_room", fromUserId: demo.lead.id, fromName: "Theo Grant", text, at });
      const texts = async (who: string) => (await chat.history("room:acme_room", demo[who].id)).map((m) => m.text);
      const [given] = await tx`select extract(epoch from now())::float8 * 1000 as at`; // the moment of this transaction
      await tx`update public.people set created_at = now() - interval '9 days' where is_demo`;
      await tx`delete from public.guest_rooms where person_id = ${demo.guest.id}`;
      await tx`insert into public.guest_rooms (person_id, zone_id) values (${demo.guest.id}, 'acme_room')`;
      await say("They are slow to pay.", (given.at as number) - 60_000);
      await say("Welcome, Sam!", (given.at as number) + 1_000);
      expect(await texts("guest")).toEqual(["Welcome, Sam!"]);
      expect(await chat.unread(demo.guest.id)).toEqual({ "room:acme_room": 1 });
      expect(await texts("member")).toEqual(["They are slow to pay.", "Welcome, Sam!"]);
      expect(await chat.unread(demo.member.id)).toEqual({ "room:acme_room": 2 });
    });
  });
});

describe.runIf(seeded)("a room that changes hands", () => {
  const room = "room:project_room_9"; // nobody's in the seed
  const open = async (tx: Tx) => {
    const chat = databaseChat(tx as unknown as postgres.Sql, office);
    await tx`update public.people set created_at = now() - interval '9 days' where is_demo`;
    let at = Date.now();
    return {
      say: (text: string) => chat.add({ id: randomUUID(), channel: room, fromUserId: demo.admin.id, fromName: "Maya Patel", text, at: (at += 1000) }),
      texts: async () => (await chat.history(room, demo.member.id)).map((m) => m.text),
      unread: async () => (await chat.unread(demo.member.id))[room] ?? 0,
      give: async (client: string | null, project: string | null = null) => {
        await become(tx, "admin");
        await tx`select public.assign_room('project_room_9', ${client}, ${project})`;
        await superuser(tx);
      },
    };
  };

  it("keeps its chat with the client it was written for, and gives it back with the room", async () => {
    await as(null, async (tx) => {
      const { say, texts, unread, give } = await open(tx);
      const [globex, initech] = [await clientId("Globex"), await clientId("Initech")];
      await say("Whose room is this?");
      await give(globex);
      await say("Globex may leave us.");
      expect(await texts()).toEqual(["Whose room is this?", "Globex may leave us."]);
      await give(initech);
      expect(await texts()).toEqual(["Whose room is this?"]);
      expect(await unread()).toBe(1);
      await say("Welcome, Initech.");
      expect(await texts()).toEqual(["Whose room is this?", "Welcome, Initech."]);
      await give(null);
      expect(await texts()).toEqual(["Whose room is this?"]);
      await give(globex);
      expect(await texts()).toEqual(["Whose room is this?", "Globex may leave us."]);
    });
  });

  it("counts a project's room as its client's, and shows nothing of a client that was deleted", async () => {
    await as(null, async (tx) => {
      const { say, texts, give } = await open(tx);
      const globex = await clientId("Globex");
      const [project] = await tx`select id from public.projects where client_id = ${globex} limit 1`;
      await give(null, project.id as string);
      await say("The migration is late.");
      await give(globex);
      expect(await texts()).toEqual(["The migration is late."]);
      await tx`delete from public.clients where id = ${globex}`;
      expect(await texts()).toEqual([]);
    });
  });
});

describe.runIf(seeded)("review: people and sign-in", () => {
  it("S11: the last admin cannot step down", async () => {
    await expect(as(demo.admin, (tx) => tx`select public.set_role(${demo.admin.id}, 'member')`)).rejects.toThrow(/last admin/);
  });

  it("S10: an admin removes a person; members cannot, and nobody removes the owner", async () => {
    await expect(as(demo.member, (tx) => tx`select public.remove_person(${demo.guest.id})`)).rejects.toThrow(/forbidden/);
    await expect(as(demo.admin, (tx) => tx`select public.remove_person(${demo.admin.id})`)).rejects.toThrow(/yourself|last admin/);
    await as(demo.admin, async (tx) => {
      await tx`select public.remove_person(${demo.member.id})`;
      await superuser(tx);
      expect(await tx`select 1 from public.people where id = ${demo.member.id}`).toHaveLength(0);
      expect(await tx`select 1 from public.client_team where person_id = ${demo.member.id}`).toHaveLength(0);
      // Their tasks stay, without an owner.
      expect((await tx`select count(*)::int as n from public.tasks where title = 'Migrate the product pages' and owner_id is null`)[0].n).toBe(1);
      await tx`update public.people set is_owner = true where id = ${demo.lead.id}`;
      await become(tx, "admin");
      await expect(tx.savepoint((s) => s`select public.remove_person(${demo.lead.id})`)).rejects.toThrow(/owner/);
    });
  });

  it("S12: an invite needs proof of the inbox, and an owner invite decides who owns the office", async () => {
    await as(null, async (tx) => {
      const [ann, bob] = ["ann", "bob"].map((n) => `${n}-review@example.test`);
      const ids: Record<string, string> = {};
      for (const mail of [ann, bob]) ids[mail] = (await tx`insert into auth.users (id, email) values (gen_random_uuid(), ${mail}) returning id`)[0].id;
      await tx`insert into public.invites (office_id, email, role, is_owner) values (${office}, ${ann}, 'admin', true)`;
      const signIn = async (mail: string, method: string) => {
        await tx`reset role`;
        await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: ids[mail], role: "authenticated", email: mail, amr: [{ method, timestamp: 1 }] })}, true)`;
        await tx`set local role authenticated`;
        return tx.savepoint(async (s) => (await s`select * from public.claim_membership()`)[0]);
      };
      await expect(signIn(ann, "password")).rejects.toThrow(/email link/);
      await expect(signIn(bob, "otp")).rejects.toThrow(/not invited/); // no real people yet, but the owner is named
      const me = await signIn(ann, "otp");
      expect([me.role, me.is_owner]).toEqual(["admin", true]);
    });
  });
});

describe.runIf(seeded)("review: a change holds only what it changes (R23)", () => {
  const openTask = async () => (await sql!`
    select t.id, t.title, t.status, t.due_date::text as due from public.tasks t join public.projects p on p.id = t.project_id
    where p.name = 'Website relaunch' and p.client_id in (select id from public.clients where office_id = ${office})
      and t.status <> 'done' and t.due_date is not null order by t.title limit 1`)[0] as { id: string; title: string; status: string; due: string };

  it("leaves out what the record already says, so an everyday change does not wait for the Lead", async () => {
    const t = await openTask();
    const echoed = json({ title: t.title, due_date: t.due, status: "done" });
    await as(demo.member, async (tx) => {
      const [ada] = await tx`select fields, kind, status from public.propose_ai_change('task', 'update', ${t.id}, ${echoed}::jsonb, 'Done')`;
      expect(ada).toMatchObject({ fields: { status: "done" }, kind: "everyday", status: "pending" });
      const [priya] = await tx`select fields, kind, status from public.propose_change('task', 'update', ${t.id}, ${echoed}::jsonb, 'Done')`;
      expect(priya).toMatchObject({ fields: { status: "done" }, kind: "everyday", status: "approved" });
    });
  });

  it("a change waiting for approval cannot put back a value that moved in the meantime", async () => {
    const t = await openTask();
    await as(demo.lead, async (tx) => {
      const [c] = await tx`select id from public.propose_ai_change('task', 'update', ${t.id}, ${json({ due_date: t.due, status: "done" })}::jsonb, 'Done')`;
      await tx`select public.propose_change('task', 'update', ${t.id}, '{"due_date":"2027-02-26"}'::jsonb, 'Later')`;
      const [decided] = await tx`select status from public.decide_change(${c.id}, true)`;
      expect(decided.status).toBe("approved"); // the date is not part of it any more, so it is not out of date either
      const [now] = await tx`select status, due_date::text as due from public.tasks where id = ${t.id}`;
      expect(now).toEqual({ status: "done", due: "2027-02-26" });
    });
  });

  it("says so when nothing would change, and lets a meeting repeat what is known", async () => {
    const t = await openTask();
    const same = json({ title: t.title, status: t.status });
    for (const propose of ["propose_change", "propose_ai_change"]) {
      await expect(as(demo.member, (tx) => tx`select public.${tx(propose)}('task', 'update', ${t.id}, ${same}::jsonb, 'x')`)).rejects.toThrow(/nothing would change/);
    }
    await as(null, async (tx) => {
      const filed = await tx`insert into public.changes (client_id, target, action, target_id, fields, before, kind, summary, source)
        values (${await clientId("Acme Co")}, 'task', 'update', ${t.id}, ${same}, public.row_of('task', ${t.id}), 'everyday', 'Said again', 'meeting') returning id`;
      expect(filed).toHaveLength(0);
    });
  });
});

describe.runIf(seeded)("review: correcting mistakes (PRODUCT_REVIEW.md, P7)", () => {
  it("the Lead renames a client, with a line in its history; others may not", async () => {
    const acme = await clientId("Acme Co");
    await as(demo.lead, async (tx) => {
      await tx`select public.rename_client(${acme}, ' Acme Group ')`;
      expect((await tx`select name from public.clients where id = ${acme}`)[0].name).toBe("Acme Group");
      expect(await tx`select 1 from public.timeline where client_id = ${acme} and text = 'Renamed from Acme Co to Acme Group'`).toHaveLength(1);
      await expect(tx.savepoint((s) => s`select public.rename_client(${acme}, '  ')`)).rejects.toThrow(/check constraint/);
    });
    await expect(as(demo.member, (tx) => tx`select public.rename_client(${acme}, 'Mine now')`)).rejects.toThrow(/forbidden/);
  });

  it("only an admin removes a client, and everything filed under it goes along", async () => {
    const acme = await clientId("Acme Co");
    await expect(as(demo.lead, (tx) => tx`select public.delete_client(${acme})`)).rejects.toThrow(/forbidden/);
    await as(demo.admin, async (tx) => {
      await tx`select public.delete_client(${acme})`;
      await superuser(tx);
      for (const table of ["clients", "projects", "promises", "timeline", "changes", "client_team", "brain_pages", "search_docs", "room_records"]) {
        expect(await tx`select 1 from ${tx(`public.${table}`)} where ${tx(table === "clients" ? "id" : "client_id")} = ${acme}`, table).toHaveLength(0);
      }
    });
    // Never by a proposed change: that would wait in an approval list like any date.
    await expect(as(demo.admin, (tx) => tx`select public.propose_change('client', 'delete', ${acme}, '{}'::jsonb, 'x')`)).rejects.toThrow(/changes_never_delete_a_client/);
  });
});

describe.runIf(seeded)("review: the brain", () => {
  it("R10: an AI line a person removed stays removed", async () => {
    const acme = await clientId("Acme Co");
    await as(null, async (tx) => {
      const [page] = await tx`insert into public.brain_pages (office_id, key, kind, title, client_id) values (${office}, 'review', 'client', 'Review page', ${acme}) returning id`;
      const [line] = await tx`insert into public.brain_lines (page_id, text, source_kind, client_id, ai_key) values (${page.id}, 'An AI line', 'record', ${acme}, 'k') returning id`;
      await become(tx, "lead");
      await tx`select public.edit_brain_line(${line.id}, '')`;
      expect(await tx`select 1 from public.brain_lines where page_id = ${page.id}`).toHaveLength(0);
      await superuser(tx);
      // The writer still finds its key, marked as a person's decision, so it does not write it again.
      expect((await tx`select author, hidden from public.brain_lines where page_id = ${page.id}`)[0]).toEqual({ author: "person", hidden: true });
    });
  });
});
