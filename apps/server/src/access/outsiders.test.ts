import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { as, clientId, demo, office, seeded, sql, type Tx } from "./testDb.js";
import { fillOffice, reads, tables } from "./testOffice.js";

/**
 * What people outside the team can read, table by table (docs/rethink/REVIEW.md S18, S19). The list
 * of tables is the database's own, so a new table is covered from the day it is added.
 */
afterAll(async () => {
  await sql?.end();
});

const signIn = async (tx: Tx, id: string, role = "authenticated") => {
  await tx`reset role`;
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: id, role })}, true)`;
  if (role === "anon") await tx`set local role anon`;
  else await tx`set local role authenticated`;
};

/** The demo office with something in every table. Sam (a guest) and Priya (a member) were in the meeting. */
const fill = async (tx: Tx) => fillOffice(tx, { office, guest: demo.guest.id, member: demo.member.id, acme: await clientId("Acme Co") });

describe.runIf(seeded)("what outsiders read, table by table", () => {
  it("starts with something in every table (add a row to `fill` for a new one)", async () => {
    await as(null, async (tx) => {
      await fill(tx);
      expect(await reads(tx)).toEqual(await tables(tx));
    });
  });

  it("is nothing for a visitor, a stranger who signed in, and somebody an admin removed", async () => {
    await as(null, async (tx) => {
      await fill(tx);
      await signIn(tx, demo.member.id);
      const before = await reads(tx);
      expect(before).toEqual(expect.arrayContaining(["clients", "meeting_transcripts", "ada_drafts", "storage.objects"]));
      await signIn(tx, demo.admin.id);
      await tx`select public.remove_person(${demo.member.id})`;
      await signIn(tx, demo.member.id);
      expect(await reads(tx)).toEqual([]);
      await signIn(tx, randomUUID());
      expect(await reads(tx)).toEqual([]);
      await signIn(tx, randomUUID(), "anon");
      expect(await reads(tx)).toEqual([]);
    });
  });

  it("is, for a guest, the office itself: also nothing of a meeting they were in (Q48, Q49)", async () => {
    await as(null, async (tx) => {
      await fill(tx);
      await signIn(tx, demo.guest.id);
      expect(await reads(tx)).toEqual(["guest_rooms", "office_settings", "offices", "people", "room_records"]);
    });
  });
});

describe.skipIf(seeded)("what outsiders read", () => {
  it.skip("needs the local database: pnpm db:start && pnpm db:reset", () => {});
});
