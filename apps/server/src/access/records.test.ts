import { afterAll, describe, expect, it } from "vitest";
import { as, clientId, demo, seeded, sql, type Tx } from "./testDb.js";

/** Records and approvals in the database (M4, Q45/Q46). Skipped without the local database. */
afterAll(async () => {
  await sql?.end();
});

const pending = (tx: Tx, summary: string) => tx`select id, status, kind from public.changes where summary = ${summary}`.then((r) => r[0]);
const taskId = (tx: Tx, title: string) => tx`select id, status, due_date from public.tasks where title = ${title}`.then((r) => r[0]);
const refused = (p: Promise<unknown>) => p.then(() => "allowed", (e: Error) => e.message);

describe.runIf(seeded)("records and approvals (seeded demo office)", () => {
  it("marks dates, milestones, client status and deletions important; the rest everyday", async () => {
    const kinds = await as(demo.member, async (tx) => (await tx`
      select public.change_kind('task', 'update', '{"status":"done"}') as a,
             public.change_kind('task', 'update', '{"due_date":"2027-01-01"}') as b,
             public.change_kind('milestone', 'update', '{"name":"x"}') as c,
             public.change_kind('client', 'update', '{"status":"at_risk"}') as d,
             public.change_kind('promise', 'delete', '{}') as e,
             public.change_kind('promise', 'create', '{"text":"x"}') as f`)[0]);
    expect(kinds).toEqual({ a: "everyday", b: "important", c: "important", d: "important", e: "important", f: "everyday" });
  });

  it("applies a team member's everyday change at once and writes the timeline", async () => {
    const out = await as(demo.member, async (tx) => {
      const t = await taskId(tx, "Write the launch checklist");
      const [ch] = await tx`select * from public.propose_change('task', 'update', ${t.id}, '{"status":"in_progress"}', 'Launch checklist: in progress')`;
      const after = await taskId(tx, "Write the launch checklist");
      const line = await tx`select text from public.timeline where change_id = ${ch.id}`;
      return { status: ch.status, task: after.status, line: line[0]?.text };
    });
    expect(out).toEqual({ status: "approved", task: "in_progress", line: "Launch checklist: in progress" });
  });

  it("leaves a Member's important change waiting for the Lead, who approves it", async () => {
    const out = await as(null, async (tx) => {
      const signIn = (who: { id: string; email: string }) =>
        tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: who.id, role: "authenticated", email: who.email })}, true)`;
      await tx`set local role authenticated`;
      await signIn(demo.member);
      const t = await taskId(tx, "Migrate the product pages");
      const [ch] = await tx`select * from public.propose_change('task', 'update', ${t.id}, '{"due_date":"2027-01-19"}', 'Product pages due 19 Jan')`;
      const memberApproves = await tx`savepoint s`.then(() => tx`select public.decide_change(${ch.id}, true)`).then(() => "allowed", (e: Error) => e.message);
      await tx`rollback to savepoint s`;
      await signIn(demo.lead);
      const [done] = await tx`select * from public.decide_change(${ch.id}, true)`;
      const after = await taskId(tx, "Migrate the product pages");
      return { first: ch.status, memberApproves, decided: done.status, due: String(after.due_date) };
    });
    expect(out.first).toBe("pending");
    expect(out.memberApproves).toMatch(/forbidden/);
    expect(out.decided).toBe("approved");
    expect(out.due).toMatch(/2027-01-19|Jan 19 2027/);
  });

  it("lets the seeded everyday change be approved by Initech's team, not by Theo", async () => {
    const summary = "Train the support team: in progress";
    const theo = await as(demo.lead, async (tx) => refused(tx`select public.decide_change(${(await pending(tx, summary)).id}, true)`));
    expect(theo).toMatch(/forbidden/);
    const priya = await as(demo.member, async (tx) => (await tx`select status from public.decide_change(${(await pending(tx, summary)).id}, true)`)[0].status);
    expect(priya).toBe("approved");
  });

  it("marks a change stale when the record moved on since it was proposed", async () => {
    const status = await as(demo.lead, async (tx) => {
      const ch = await pending(tx, "Move Go-live to 5 Feb");
      // Someone moved Go-live in the meantime (as the database owner, outside the rules).
      await tx`reset role`;
      await tx`update public.milestones set due_date = '2027-02-12' where name = 'Go-live'`;
      await tx`set local role authenticated`;
      return (await tx`select status from public.decide_change(${ch.id}, true)`)[0].status;
    });
    expect(status).toBe("stale");
  });

  it("refuses guests, fields outside the list, and records you cannot see", async () => {
    const acme = await clientId("Acme Co");
    const globex = await clientId("Globex");
    expect(await as(demo.guest, (tx) => refused(tx`select public.propose_change('client', 'update', ${acme}, '{"status":"paused"}', 'x')`))).toMatch(/forbidden/);
    expect(await as(demo.member, (tx) => refused(tx`select public.propose_change('client', 'update', ${acme}, '{"is_private":true}', 'x')`))).toMatch(/cannot set/);
    expect(await as(demo.member, (tx) => refused(tx`select public.propose_change('client', 'update', ${globex}, '{"status":"paused"}', 'x')`))).toMatch(/forbidden/);
    expect(await as(demo.admin, (tx) => refused(tx`select public.apply_change(null, null)`))).toMatch(/permission denied/);
  });

  it("hides private clients' records, changes and timeline, and lets only admins give rooms", async () => {
    const theoSees = await as(demo.lead, async (tx) => ({
      tasks: (await tx`select title from public.tasks where title = 'Map the legacy fields'`).length,
      timeline: (await tx`select 1 from public.timeline t join public.clients c on c.id = t.client_id where c.name = 'Globex'`).length,
      rooms: (await tx`select zone_id from public.room_records order by zone_id`).map((r) => r.zone_id),
    }));
    expect(theoSees).toEqual({ tasks: 0, timeline: 0, rooms: ["acme_room", "project_room"] });
    const acme = await clientId("Acme Co");
    expect(await as(demo.lead, (tx) => refused(tx`select public.assign_room('boardroom', ${acme})`))).toMatch(/forbidden/);
    expect(await as(demo.admin, (tx) => refused(tx`select public.assign_room('boardroom', ${acme})`))).toBe("allowed");
  });

  it("knows since when a room is its client's: giving it to the same one again changes nothing", async () => {
    const [acme, initech] = [await clientId("Acme Co"), await clientId("Initech")];
    const days = await as(demo.admin, async (tx) => {
      const held = async () => (await tx`select round(extract(epoch from now() - since) / 86400)::int as days from public.room_records where zone_id = 'acme_room'`)[0].days;
      await tx`select public.assign_room('acme_room', ${acme})`;
      const same = await held();
      await tx`select public.assign_room('acme_room', ${initech})`;
      return [same, await held()];
    });
    expect(days).toEqual([30, 0]);
  });
});

describe.skipIf(seeded)("records and approvals", () => {
  it.skip("needs the local database: pnpm db:start && pnpm db:reset", () => {});
});
