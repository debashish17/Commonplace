import { describe, expect, it } from "vitest";
import { newOffice } from "./offices.js";
import { demo, office as home, seeded, sql, type Tx } from "./testDb.js";

/** `pnpm office:new`: an office for somebody who asked, which they own once they sign in. */
const inside = async (run: (tx: Tx) => Promise<void>) => {
  const ROLLBACK = new Error("rollback");
  await sql!.begin(async (tx) => { await run(tx); throw ROLLBACK; }).catch((e: unknown) => { if (e !== ROLLBACK) throw e; });
};
const signIn = async (tx: Tx, id: string, email: string) => {
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: id, role: "authenticated", email, amr: [{ method: "otp", timestamp: 1 }] })}, true)`;
  await tx`set local role authenticated`;
};

describe.skipIf(!seeded)("a new office", () => {
  it("is empty, and its owner lands in it as its admin with the first sign-in", async () => {
    await inside(async (tx) => {
      const made = await newOffice(tx, " Studio North ", "Ann@Studio.test");
      expect(made).toMatchObject({ name: "Studio North", owner: "ann@studio.test" });
      expect((await tx`select count(*)::int as n from public.clients where office_id = ${made.id}`)[0].n).toBe(0);
      expect((await tx`select layout from public.office_settings where office_id = ${made.id}`)).toHaveLength(1);

      const [{ id }] = await tx`insert into auth.users (id, email) values (gen_random_uuid(), 'ann@studio.test') returning id`;
      await signIn(tx, id as string, "ann@studio.test");
      const [me] = await tx`select office_id, role, is_owner from public.claim_membership('Ann')`;
      expect(me).toEqual({ office_id: made.id, role: "admin", is_owner: true });
      // and she reads nothing of the team's office
      expect(await tx`select 1 from public.clients where office_id = ${home}`).toHaveLength(0);
    });
  });

  it("is not made for somebody who is in an office already, or twice under one name", async () => {
    await inside(async (tx) => {
      await expect(newOffice(tx, "Elsewhere", demo.admin.email)).rejects.toThrow(/already in the office/);
      await newOffice(tx, "Studio North", "ann@studio.test");
      await expect(newOffice(tx, "studio north", "bo@studio.test")).rejects.toThrow(/called "studio north" already/);
      await expect(newOffice(tx, "Other", "ann@studio.test")).rejects.toThrow(/already invited to own/);
      await expect(newOffice(tx, "  ", "x@y.test")).rejects.toThrow(/1 to 60/);
      await expect(newOffice(tx, "Fine", "not an address")).rejects.toThrow(/not an email address/);
    });
  });
});

describe.skipIf(!seeded)("a request on the site", () => {
  it("is answered by the office made for it", async () => {
    await inside(async (tx) => {
      await tx`insert into public.visitor_notes (kind, email, team) values ('access', 'cy@studio.test', 'Studio Cy')`;
      const made = await newOffice(tx, "Studio Cy", "Cy@Studio.test");
      expect((await tx`select status, office_id from public.visitor_notes where email = 'cy@studio.test'`)[0]).toEqual({ status: "done", office_id: made.id });
    });
  });
});
