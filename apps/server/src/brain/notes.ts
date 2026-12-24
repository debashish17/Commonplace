import type postgres from "postgres";
import { isRoomNote } from "@office/shared";

/**
 * Room chat that feeds the brain (M7): a decision or note said in a room assigned to a client
 * (directly or through one of its projects) is kept as a room note. Returns whether it was kept.
 */
export async function keepRoomNote(sql: postgres.Sql, zoneId: string, authorId: string, text: string): Promise<boolean> {
  if (!isRoomNote(text) || !/^[0-9a-f-]{36}$/i.test(authorId)) return false;
  const [room] = await sql`
    select coalesce(r.client_id, p.client_id) as client_id
    from public.room_records r left join public.projects p on p.id = r.project_id
    where r.zone_id = ${zoneId}`;
  if (!room?.client_id) return false;
  const [person] = await sql`select id from public.people where id = ${authorId} and role <> 'guest'`;
  if (!person) return false;
  await sql`insert into public.room_notes (zone_id, client_id, author_id, text) values (${zoneId}, ${room.client_id}, ${authorId}, ${text.trim()})`;
  return true;
}
