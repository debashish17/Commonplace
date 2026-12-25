import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type postgres from "postgres";
import { DEMO_MINUTES, DEMO_PEOPLE, demoEmail, demoKeyOf, type DemoEntry, type DemoKey } from "@office/shared";
import { officeToday } from "../clock.js";
import { daysFrom, demoLook, writeDemo, type DemoIds } from "./content.js";

/**
 * The public demo: each visitor gets a copy of the demo office to themselves, and may let friends
 * in by a link. It lasts an hour at most and is deleted with everything in it, its accounts too.
 * Offices are kept apart by the database (supabase/migrations/*_offices.sql); this file makes them
 * and clears them away.
 */
export const MAX_COPIES = 30;

const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
/** 16 letters nobody guesses: 79 bits. */
const newCode = (): string => Array.from(randomBytes(16), (b) => LETTERS[b % LETTERS.length]).join("");
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
const emailIn = (office: string, key: DemoKey): string => demoEmail(key, office.slice(0, 13));

export type Copy = { office: string; people: { id: string; key: DemoKey; name: string }[]; endsAt: Date };

export class DemoCopies {
  /** `secret` makes the accounts' passwords, so that none is stored; losing it only ends open copies. */
  constructor(private readonly sql: postgres.Sql, private readonly secret: string, private readonly most = MAX_COPIES) {}

  private password(personId: string): string {
    return createHmac("sha256", this.secret).update(personId).digest("base64url");
  }

  /** A new copy, and the way in as its admin. Null: as many are open as this server takes. */
  async open(as: DemoKey = "admin"): Promise<DemoEntry | null> {
    return this.sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext('demo.copies'))`; // two at once would both see the last free place
      const [{ n }] = await tx`select count(*)::int as n from public.offices where kind = 'demo' and ends_at > now()`;
      if (n >= this.most) return null;
      const [office] = await tx`insert into public.offices (name, kind, ends_at, join_code) values ('Demo office', 'demo', ${later(DEMO_MINUTES.idle)}, ${newCode()}) returning id`;
      const ids = {} as DemoIds;
      for (const p of DEMO_PEOPLE) {
        const id = (ids[p.key] = randomUUID());
        const email = emailIn(office.id, p.key);
        // What the sign-in service itself writes for an address that was confirmed. It is asked for
        // a password that no person chose or typed, so the cheapest hash is enough.
        await tx`insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
            created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
          values (${id}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', ${email}, extensions.crypt(${this.password(id)}, extensions.gen_salt('bf', 4)), now(),
            '{}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', '')`;
        await tx`insert into public.people (id, office_id, name, email, role, is_demo, look) values (${id}, ${office.id}, ${p.name}, ${email}, ${p.role}, true, ${tx.json(demoLook(p.key))})`;
      }
      await writeDemo(tx, { office: office.id, ids, days: daysFrom(officeToday()), lived: true, goLiveWaiting: false });
      return { email: emailIn(office.id, as), password: this.password(ids[as]) };
    });
  }

  /** The copy a link opens, while it lasts. */
  async byCode(code: string): Promise<Copy | null> {
    const [office] = await this.sql`select id, ends_at from public.offices where join_code = ${code} and kind = 'demo' and ends_at > now()`;
    return office ? { office: office.id, endsAt: office.ends_at, people: await this.peopleOf(office.id) } : null;
  }

  /** The way in as one of a copy's four people, for a friend, or for its visitor to see it as they do. */
  enterAs(copy: Copy, key: DemoKey): DemoEntry | null {
    const person = copy.people.find((p) => p.key === key);
    return person ? { email: emailIn(copy.office, key), password: this.password(person.id) } : null; // null: removed by whoever plays the admin
  }

  /** The copy somebody is in. Null: they are in none, or it has ended. */
  async of(personId: string): Promise<Copy | null> {
    const [office] = await this.sql`
      select o.id, o.ends_at from public.offices o join public.people p on p.office_id = o.id
      where p.id = ${personId} and o.kind = 'demo' and o.ends_at > now()`;
    return office ? { office: office.id, endsAt: office.ends_at, people: await this.peopleOf(office.id) } : null;
  }

  private async peopleOf(office: string): Promise<Copy["people"]> {
    const rows = await this.sql`select id, name, email from public.people where office_id = ${office} and is_demo`;
    const byKey = new Map(rows.map((r) => [demoKeyOf(r.email), r]));
    return DEMO_PEOPLE.flatMap(({ key }) => {
      const r = byKey.get(key);
      return r ? [{ id: r.id as string, key, name: r.name as string }] : [];
    });
  }

  /** Somebody is in: the copy lasts its whole time. */
  async entered(office: string): Promise<void> {
    await this.sql`update public.offices set ends_at = created_at + make_interval(mins => ${DEMO_MINUTES.whole}) where id = ${office} and kind = 'demo' and ends_at > now()`;
  }

  /** Nobody is in: it waits a while for them to come back. */
  async left(office: string): Promise<void> {
    await this.sql`update public.offices set ends_at = least(ends_at, now() + make_interval(mins => ${DEMO_MINUTES.idle})) where id = ${office} and kind = 'demo' and ends_at > now()`;
  }

  /** Delete the copies that are over: their records go with the office, and then their accounts. */
  async sweep(): Promise<number> {
    return this.sql.begin(async (tx) => {
      const over = (await tx`select id from public.offices where kind = 'demo' and ends_at <= now() for update skip locked`).map((o) => o.id as string);
      if (!over.length) return 0;
      await tx`delete from public.offices where id in ${tx(over)}`;
      // By address: somebody whom the copy's admin removed still has an account.
      await tx`delete from auth.users where email in ${tx(over.flatMap((office) => DEMO_PEOPLE.map((p) => emailIn(office, p.key))))}`;
      return over.length;
    });
  }
}
