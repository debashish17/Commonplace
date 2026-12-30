-- A room's chat belongs to the client the room was given to when it was written (REVIEW.md, "Found
-- and not fixed", decided 2026-12-31). A room that changes hands shows its new client none of it,
-- and shows it again when the old client comes back. What was said while the room was nobody's stays.

-- No foreign key: when a client is deleted its room is open to all again, and what was written for
-- that client must not be.
alter table public.chat_messages add column client_id uuid;

/** Whose room a channel is now: the client, or the client of its project. Null: nobody's, or no room. */
create function public.channel_client(office uuid, channel text) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(r.client_id, p.client_id)
  from public.room_records r left join public.projects p on p.id = r.project_id
  where r.office_id = office and 'room:' || r.zone_id = channel
$$;
revoke all on function public.channel_client(uuid, text) from public, anon, authenticated;

create function public.chat_of_client() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.client_id := public.channel_client(new.office_id, new.channel);
  return new;
end $$;
revoke all on function public.chat_of_client() from public, anon, authenticated;
create trigger chat_messages_client before insert on public.chat_messages for each row execute function public.chat_of_client();

-- What is there already: since a room was last given to somebody it is theirs. Whose it was before
-- was not kept, so earlier messages belong to nobody who can be named, and are not shown.
update public.chat_messages m
set client_id = case when m.at >= r.since then public.channel_client(m.office_id, m.channel) else '00000000-0000-0000-0000-000000000000' end
from public.room_records r
where r.office_id = m.office_id and m.channel = 'room:' || r.zone_id;
