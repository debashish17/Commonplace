import { describe, expect, it } from "vitest";
import { operatorDesk } from "./operator.js";
import { demo, office as home, seeded, sql, type Tx } from "./access/testDb.js";

/** The operator's page: only the owner of the first office; every office; requests; counts. */
const inside = async (run: (tx: Tx) => Promise<void>) => {
  const ROLLBACK = new Error("rollback");
  await sql!.begin(async (tx) => { await run(tx); throw ROLLBACK; }).catch((e: unknown) => { if (e !== ROLLBACK) throw e; });
};

describe.skipIf(!seeded)("the operator", () => {
  it("is the owner of the first office, and nobody else", async () => {
    await inside(async (tx) => {
      const desk = operatorDesk(tx);
      await tx`update public.people set is_owner = false where office_id = ${home}`;
      expect(await desk.isOperator(demo.admin.id)).toBe(false);
      await tx`update public.people set is_owner = true where id = ${demo.admin.id}`;
      expect(await desk.isOperator(demo.admin.id)).toBe(true);
      expect(await desk.isOperator(demo.member.id)).toBe(false);
    });
  });

  it("sees every team office and the requests, and makes an office for one", async () => {
    await inside(async (tx) => {
      const desk = operatorDesk(tx);
      await tx`insert into public.visitor_notes (kind, email, team) values ('access', 'dee@studio.test', 'Studio Dee, 4 people')`;
      const before = await desk.view();
      expect(before.offices.find((o) => o.home)?.clients).toBeGreaterThan(0);
      const note = before.notes.find((n) => n.email === "dee@studio.test")!;
      expect(note).toMatchObject({ kind: "access", status: "new", signedIn: false });

      const made = await desk.makeOffice("Studio Dee", "dee@studio.test");
      const after = await desk.view();
      expect(after.offices.find((o) => o.id === made.id)).toMatchObject({ name: "Studio Dee", owner: null, ownerInvited: "dee@studio.test", people: 0, home: false });
      expect(after.notes.find((n) => n.id === note.id)).toMatchObject({ status: "done", officeId: made.id });
      expect(after.days.at(-1)?.counts.office).toBeGreaterThanOrEqual(1);

      await desk.noteDone(note.id, false);
      expect((await desk.view()).notes.find((n) => n.id === note.id)?.status).toBe("new");
    });
  });

  it("deletes an office only by its exact name, and never the first one", async () => {
    await inside(async (tx) => {
      const desk = operatorDesk(tx);
      const made = await desk.makeOffice("Studio Eve", "eve@studio.test");
      await expect(desk.deleteOffice(home, "Our office")).rejects.toThrow(/first office/);
      await expect(desk.deleteOffice(made.id, "studio eve")).rejects.toThrow(/exactly/);
      await desk.deleteOffice(made.id, "Studio Eve");
      expect(await tx`select 1 from public.offices where id = ${made.id}`).toHaveLength(0);
      expect(await tx`select 1 from public.invites where email = 'eve@studio.test'`).toHaveLength(0);
    });
  });

  it("lists what broke, most often first, and does not count it as a click", async () => {
    await inside(async (tx) => {
      const desk = operatorDesk(tx);
      await tx`delete from public.site_counts`;
      await desk.seen({ kind: "error", path: "/office", label: "RangeError" });
      for (let i = 0; i < 2; i++) await desk.seen({ kind: "error", path: "/office", label: "TypeError: x is not a function" });
      const v = await desk.view();
      expect(v.faults.map((f) => [f.label, f.count])).toEqual([["TypeError: x is not a function", 2], ["RangeError", 1]]);
      expect(v.clicks).toEqual([]);
    });
  });

  it("counts visits and clicks by page and label, with nothing about who", async () => {
    await inside(async (tx) => {
      const desk = operatorDesk(tx);
      await desk.seen({ kind: "visit", path: "/pricing", label: "" });
      await desk.seen({ kind: "visit", path: "/pricing", label: "" });
      await desk.seen({ kind: "click", path: "/", label: "Walk in" });
      const v = await desk.view();
      expect(v.pages.find((p) => p.path === "/pricing")?.count).toBeGreaterThanOrEqual(2);
      expect(v.clicks.find((c) => c.label === "Walk in")?.count).toBeGreaterThanOrEqual(1);
      expect(Object.keys((await tx`select * from public.site_counts limit 1`)[0])).toEqual(["day", "kind", "path", "label", "count"]);
    });
  });
});
