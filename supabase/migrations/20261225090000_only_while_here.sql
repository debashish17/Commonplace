-- What you may read ends with your place in the office (REVIEW.md S18 to S20).

-- S19: an admin takes away somebody's place in the office, not their sign-in, which goes on working.
-- Every rule asks for that place first, except this one: whoever was removed went on reading the
-- notes and transcripts of every meeting they had been in.
create or replace function public.attended(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_role() is not null
    and exists (select 1 from public.meetings m where m.id = mid and auth.uid() = any (m.attendees))
$$;

-- The files they had uploaded, too.
alter policy documents_read_own on storage.objects using (
  bucket_id = 'documents' and public.my_role() in ('admin', 'member') and (owner = auth.uid() or public.is_admin()));

-- S18 (Q49): a guest reads the notes of a meeting they were in, not every word of it. Asked in for the
-- last five minutes, they could read what had been said about them before.
create or replace function public.can_read_transcript(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or (public.attended(mid) and public.my_role() <> 'guest') or (public.sees_whole_meeting(mid) and exists (
    select 1 from public.meeting_topics t where t.meeting_id = mid and public.leads_client(t.client_id)))
$$;

-- S20: a guest reads a room's chat from when they were given the room, not what the team wrote
-- there before. The server asks for this date with every page of chat (chat/store.ts).
alter table public.guest_rooms add column since timestamptz not null default now();
