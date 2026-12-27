import type postgres from "postgres";
import type { MyRequest, VisitorNote } from "@office/shared";

/**
 * What visitors send the developer from /contact, and what somebody with no office yet asks for
 * after signing in (2026-12-28). Kept in visitor_notes, which only this server writes.
 */
export function visitorNotes(sql: postgres.Sql, verify: (token: string) => Promise<{ userId: string; clientId?: string }>) {
  return {
    async keep(n: VisitorNote, from: { personId: string } | null): Promise<void> {
      await sql`insert into public.visitor_notes (kind, name, email, team, message, page, person_id)
        values (${n.kind}, ${n.name}, ${n.email}, ${n.team}, ${n.message}, ${n.page}, ${from?.personId ?? null})`;
    },
    async mine(personId: string): Promise<MyRequest> {
      const [row] = await sql`
        select n.created_at, n.status, n.team from public.visitor_notes n
        where n.kind = 'access' and (n.person_id = ${personId}
          or lower(n.email) = (select lower(u.email) from auth.users u where u.id = ${personId}))
        order by n.created_at desc limit 1`;
      return row ? { sentAt: new Date(row.created_at as string).toISOString(), status: row.status as "new" | "done", team: row.team as string } : null;
    },
    /** A sign-in, not one given to a connector: its person and the address they signed in with. */
    async who(token: string): Promise<{ personId: string; email: string } | null> {
      const signed = await verify(token);
      if (signed.clientId) return null;
      const [row] = await sql`select email from auth.users where id = ${signed.userId}`;
      return row?.email ? { personId: signed.userId, email: String(row.email).toLowerCase() } : null;
    },
  };
}
