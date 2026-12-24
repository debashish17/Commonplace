-- What you may see is worked out once per search, not once per text (docs/rethink/REVIEW.md, R2).
-- With a year of data the rule ran 5,000 times in each of a question's three searches: 0.8 s.
-- The rule itself stays in one place: these only collect what can_see_* says yes to.

create function public.visible_clients() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from public.clients where public.can_see_client(id)
$$;
create function public.visible_projects() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from public.projects where public.can_see_project(id)
$$;
create function public.visible_meetings() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from public.meetings where public.can_see_meeting(id)
$$;
revoke execute on function public.visible_clients(), public.visible_projects(), public.visible_meetings() from public, anon;
grant execute on function public.visible_clients(), public.visible_projects(), public.visible_meetings() to authenticated;

alter policy search_docs_read on public.search_docs using (
  case
    when project_id is not null then project_id in (select public.visible_projects())
    when client_id is not null then client_id in (select public.visible_clients())
    when meeting_id is not null then meeting_id in (select public.visible_meetings())
    when kind in ('brain', 'document') then (select public.my_role()) in ('admin', 'member')
    else false
  end
);
