import type postgres from "postgres";
import { isRoomNote } from "@office/shared";

/**
 * Room chat that feeds the brain (M7): a decision or note said in a room assigned to a client
 * (directly or through one of its projects) is kept as a room note, filed where the room is. The
 * room is one of the author's own office.
 * Returns whether it was kept.
 */
export async function keepRoomNote(sql: postgres.Sql, zoneId: string, authorId: string, text: string): Promise<boolean> {
  if (!isRoomNote(text) || !/^[0-9a-f-]{36}$/i.test(authorId)) return false;
  const kept = await sql`
    insert into public.room_notes (zone_id, client_id, project_id, author_id, text)
    select r.zone_id, coalesce(r.client_id, p.client_id), r.project_id, pe.id, ${text.trim()}
    from public.room_records r left join public.projects p on p.id = r.project_id
    join public.people pe on pe.id = ${authorId} and pe.office_id = r.office_id and pe.role <> 'guest'
    where r.zone_id = ${zoneId} returning id`;
  return kept.length > 0;
}
