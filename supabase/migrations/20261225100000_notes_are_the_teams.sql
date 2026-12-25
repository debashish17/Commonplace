-- Q49, settled by the owner on 2026-12-25: guests read nothing of a meeting, also of one they were
-- in. Somebody on the team sends them a follow-up instead (REVIEW.md S18).
--
-- So "you were there" counts for members and admins only. It also stops at the office door, as
-- before: a removed person has no role (S19).
create or replace function public.attended(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role(), 'guest') <> 'guest'
    and exists (select 1 from public.meetings m where m.id = mid and auth.uid() = any (m.attendees))
$$;

create or replace function public.can_read_transcript(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or public.attended(mid) or (public.sees_whole_meeting(mid) and exists (
    select 1 from public.meeting_topics t where t.meeting_id = mid and public.leads_client(t.client_id)))
$$;
