import type postgres from "postgres";
import { CHAT_KEEP, type ChatMessage } from "@office/shared";

/**
 * Where chat is kept. Signed-in offices keep it in the database, so it outlives the server and
 * waits for people who are away; a development server without a database keeps it in memory.
 * Who may use a channel is decided before anything reaches the store (chat/desk.ts).
 */
export interface ChatStore {
  add(message: ChatMessage): Promise<void>;
  /** The newest messages of a channel this person may read, oldest first. */
  history(channel: string, personId: string): Promise<ChatMessage[]>;
  /** Messages by others since this person last read each channel. */
  unread(personId: string): Promise<Record<string, number>>;
  read(personId: string, channel: string): Promise<void>;
}

export function memoryChat(): ChatStore {
  const channels = new Map<string, ChatMessage[]>();
  const reads = new Map<string, number>();
  return {
    async add(message) {
      channels.set(message.channel, [...(channels.get(message.channel) ?? []), message].slice(-CHAT_KEEP));
    },
    async history(channel) {
      return [...(channels.get(channel) ?? [])];
    },
    async unread(personId) {
      const out: Record<string, number> = {};
      for (const [channel, list] of channels) {
        const n = list.filter((m) => m.fromUserId !== personId && m.at > (reads.get(`${personId} ${channel}`) ?? 0)).length;
        if (n) out[channel] = n;
      }
      return out;
    },
    async read(personId, channel) {
      reads.set(`${personId} ${channel}`, Date.now());
    },
  };
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * One office's chat in the database: "office" and "room:…" name a channel in each of them. A guest
 * reads a room's chat from when they were given the room (REVIEW.md S20); others have no such date.
 * What was written while a room was another client's stays with that client (chat_of_client).
 */
export function databaseChat(sql: postgres.Sql, office: string): ChatStore {
  return {
    async add(m) {
      await sql`insert into public.chat_messages (id, office_id, channel, from_id, from_name, text, at, via)
        values (${m.id}, ${office}, ${m.channel}, ${m.fromUserId}, ${m.fromName}, ${m.text}, to_timestamp(${m.at / 1000}), ${m.via ?? null})`;
    },
    async history(channel, personId) {
      const rows = await sql`
        select id, channel, from_id, from_name, text, at, via from public.chat_messages
        where office_id = ${office} and channel = ${channel}
          and (client_id is null or client_id = public.channel_client(${office}::uuid, ${channel}))
          and at >= coalesce((
          select g.since from public.guest_rooms g join public.people p on p.id = g.person_id and p.role = 'guest'
          where g.person_id::text = ${personId} and 'room:' || g.zone_id = ${channel}), '-infinity')
        order by at desc limit ${CHAT_KEEP}`;
      return rows.reverse().map((r) => ({ id: r.id, channel: r.channel, fromUserId: r.from_id, fromName: r.from_name, text: r.text, at: (r.at as Date).getTime(), ...(r.via && { via: r.via as string }) }));
    },
    async unread(personId) {
      if (!UUID.test(personId)) return {};
      const rows = await sql`
        select m.channel, count(*)::int as n
        from public.people p
        join public.chat_messages m on m.office_id = p.office_id and m.from_id <> p.id::text and (not starts_with(m.channel, 'dm:') or strpos(m.channel, p.id::text) > 0)
        left join public.chat_reads r on r.person_id = p.id and r.channel = m.channel
        left join public.guest_rooms g on p.role = 'guest' and g.person_id = p.id and m.channel = 'room:' || g.zone_id
        where p.id = ${personId} and p.office_id = ${office} and m.at > greatest(r.read_at, g.since, p.created_at)
          and (m.client_id is null or m.client_id = public.channel_client(m.office_id, m.channel))
        group by m.channel`;
      return Object.fromEntries(rows.map((r) => [r.channel as string, r.n as number]));
    },
    async read(personId, channel) {
      if (!UUID.test(personId)) return;
      await sql`insert into public.chat_reads (person_id, channel) select id, ${channel} from public.people where id = ${personId} and office_id = ${office}
        on conflict (person_id, channel) do update set read_at = now()`;
    },
  };
}
