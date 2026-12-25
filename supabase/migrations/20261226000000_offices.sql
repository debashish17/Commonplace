-- Several offices in one database: the team's own, and a private copy of the demo office for every
-- visitor of the public demo. Nobody of one office reads or changes anything of another.
--
-- A person belongs to one office. Tables that hang off a client, a project, a meeting, a page or a
-- person belong where those belong; the others carry office_id. The rules stay where they were
-- (can_see_client and its neighbours), and each now also asks whether it is my office.

create table public.offices (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 60),
  kind text not null default 'team' check (kind in ('team', 'demo')),
  created_at timestamptz not null default now(),
  -- A demo copy is over after this: its people read nothing more, and the server deletes it.
  ends_at timestamptz,
  -- Opens a demo copy to a friend, by link. Only the server reads it.
  join_code text unique,
  constraint offices_only_demos_end check ((kind = 'demo') = (ends_at is not null))
);

-- What is in the database already is one team's office.
insert into public.offices (name) values ('Our office');

do $$
declare
  t text;
  home uuid := (select id from public.offices);
begin
  foreach t in array array['people', 'invites', 'clients', 'room_records', 'meetings', 'search_docs', 'brain_pages', 'documents',
    'office_settings', 'chat_messages', 'meeting_drafts', 'data_versions', 'sync_marks'] loop
    execute format('alter table public.%I add column office_id uuid references public.offices (id) on delete cascade', t);
    execute format('update public.%I set office_id = %L', t, home);
    execute format('alter table public.%I alter column office_id set not null', t);
  end loop;
  -- What a demo copy used stays counted after the copy is gone: the demos share one daily limit.
  alter table public.ai_usage add column office_id uuid references public.offices (id) on delete set null;
  execute format('update public.ai_usage set office_id = %L', home);
end $$;

-- What was unique in the one office is unique in each.
alter table public.invites drop constraint invites_pkey, add constraint invites_pkey primary key (office_id, email);
alter table public.room_records drop constraint room_records_pkey, add constraint room_records_pkey primary key (office_id, zone_id),
  -- A room is called after its client. A meeting that was held there before is not.
  add column since timestamptz not null default now();
drop trigger clients_tell on public.clients; -- a new name is news as well
create trigger clients_tell after update of name, is_private on public.clients for each statement execute function public.tell_access_changed();
alter table public.office_settings drop constraint office_settings_pkey, drop column id, add constraint office_settings_pkey primary key (office_id);
alter table public.data_versions drop constraint data_versions_pkey, add constraint data_versions_pkey primary key (office_id, name);
alter table public.sync_marks drop constraint sync_marks_pkey, add constraint sync_marks_pkey primary key (office_id, name);
alter table public.brain_pages drop constraint brain_pages_key_key, add constraint brain_pages_key unique (office_id, key);
drop index public.brain_pages_title;
create unique index brain_pages_title on public.brain_pages (office_id, lower(title));
drop index public.chat_messages_channel_at;
create index chat_messages_channel_at on public.chat_messages (office_id, channel, at desc);
create index people_office on public.people (office_id);
create index clients_office on public.clients (office_id);
create index meetings_office on public.meetings (office_id);
create index documents_office on public.documents (office_id);
create index search_docs_office on public.search_docs (office_id);
create index meeting_drafts_office on public.meeting_drafts (office_id);
create index ai_usage_office on public.ai_usage (office_id, at desc);

-- A new office starts with its settings and its counters.
create function public.open_office() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.office_settings (office_id) values (new.id);
  insert into public.data_versions (office_id, name) values (new.id, 'records'), (new.id, 'brain');
  return null;
end $$;
create trigger offices_open after insert on public.offices for each row execute function public.open_office();

-- ---------------------------------------------------------------------------------------------
-- Who you are, and where.

create function public.my_office() returns uuid
language sql stable security definer set search_path = public as $$
  select p.office_id from public.people p join public.offices o on o.id = p.office_id
  where p.id = auth.uid() and (o.ends_at is null or o.ends_at > now())
$$;
create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select p.role from public.people p join public.offices o on o.id = p.office_id
  where p.id = auth.uid() and (o.ends_at is null or o.ends_at > now())
$$;
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = 'admin', false)
$$;
create function public.in_demo() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.offices where id = public.my_office() and kind = 'demo')
$$;
create function public.in_my_office(person uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.people where id = person and office_id = public.my_office())
$$;
-- An admin runs their own office's meetings, also those they were not in.
create function public.runs_meeting(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() and exists (select 1 from public.meetings where id = mid and office_id = public.my_office())
$$;

create or replace function public.can_see_client(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('admin', 'member'), false) and exists (
    select 1 from public.clients c
    where c.id = cid and c.office_id = public.my_office() and (not c.is_private or public.is_admin() or public.on_client_team(cid)))
$$;
create or replace function public.can_change_everyday(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_see_client(cid) and (public.is_admin() or public.on_client_team(cid))
$$;
create or replace function public.can_change_important(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_see_client(cid) and (public.is_admin() or public.leads_client(cid))
$$;
create or replace function public.can_see_meeting(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.runs_meeting(mid) or public.attended(mid) or exists (
    select 1 from public.meeting_topics t where t.meeting_id = mid and public.can_see_topic(t.client_id, t.project_id))
$$;
create or replace function public.sees_whole_meeting(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.runs_meeting(mid) or public.attended(mid) or (
    exists (select 1 from public.meeting_topics t where t.meeting_id = mid)
    and not exists (select 1 from public.meeting_topics t where t.meeting_id = mid and not public.can_see_topic(t.client_id, t.project_id)))
$$;
create or replace function public.can_read_transcript(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.runs_meeting(mid) or public.attended(mid) or (public.sees_whole_meeting(mid) and exists (
    select 1 from public.meeting_topics t where t.meeting_id = mid and public.leads_client(t.client_id)))
$$;

-- The rules are asked only about my own office's rows.
create or replace function public.visible_clients() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from public.clients where office_id = (select public.my_office()) and public.can_see_client(id)
$$;
create or replace function public.visible_projects() returns setof uuid
language sql stable security definer set search_path = public as $$
  with ours as materialized (select id from public.projects where client_id in (select public.visible_clients()))
  select id from ours where public.can_see_project(id)
$$;
create or replace function public.visible_meetings() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from public.meetings where office_id = (select public.my_office()) and public.can_see_meeting(id)
$$;

-- ---------------------------------------------------------------------------------------------
-- Reading. What you may see is worked out once for a query and not once for every row there is:
-- the rules used to ask about each record of the database, and it now holds many offices'.

alter table public.offices enable row level security;
revoke all on public.offices from anon, authenticated;
grant select (id, name, kind, created_at, ends_at) on public.offices to authenticated;
create policy offices_read on public.offices for select to authenticated using (id = (select public.my_office()));
grant select (office_id) on public.people to authenticated;

alter policy people_read on public.people using (office_id = (select public.my_office()));
alter policy invites_read on public.invites using (office_id = (select public.my_office()) and public.is_admin());
alter policy guest_rooms_read on public.guest_rooms using (public.in_my_office(person_id) and (person_id = auth.uid() or public.is_admin()));
alter policy ada_drafts_read on public.ada_drafts using (
  person_id = auth.uid() and public.in_my_office(person_id) and not exists (select 1 from unnest(client_ids) c where not public.can_see_client(c)));
alter policy room_records_read on public.room_records using (office_id = (select public.my_office()));
alter policy office_settings_read on public.office_settings using (office_id = (select public.my_office()));
alter policy ai_usage_read on public.ai_usage using (office_id = (select public.my_office()) and public.is_admin());
alter policy clients_read on public.clients using (id in (select public.visible_clients()));
alter policy client_team_read on public.client_team using (client_id in (select public.visible_clients()));
alter policy promises_read on public.promises using (client_id in (select public.visible_clients()));
alter policy projects_read on public.projects using (id in (select public.visible_projects()));
alter policy project_team_read on public.project_team using (project_id in (select public.visible_projects()));
alter policy milestones_read on public.milestones using (project_id in (select public.visible_projects()));
alter policy tasks_read on public.tasks using (project_id in (select public.visible_projects()));
alter policy changes_read on public.changes using (
  client_id in (select public.visible_clients()) and (project_id is null or project_id in (select public.visible_projects())));
alter policy timeline_read on public.timeline using (
  client_id in (select public.visible_clients()) and (project_id is null or project_id in (select public.visible_projects())));
alter policy meetings_read on public.meetings using (id in (select public.visible_meetings()));
alter policy meeting_summaries_read on public.meeting_summaries using (
  meeting_id in (select public.visible_meetings()) and public.sees_whole_meeting(meeting_id));
alter policy meeting_transcripts_read on public.meeting_transcripts using (
  meeting_id in (select public.visible_meetings()) and public.can_read_transcript(meeting_id));
alter policy meeting_topics_read on public.meeting_topics using (
  meeting_id in (select public.visible_meetings())
  and (public.runs_meeting(meeting_id) or public.attended(meeting_id) or public.can_see_topic(client_id, project_id)));

-- What can_see_brain says, for the project, the client or the whole team it is about.
alter policy brain_pages_read on public.brain_pages using (
  office_id = (select public.my_office()) and case
    when project_id is not null then project_id in (select public.visible_projects())
    when client_id is not null then client_id in (select public.visible_clients())
    else (select public.my_role()) in ('admin', 'member')
  end);
alter policy brain_lines_read on public.brain_lines using (
  not hidden and page_id in (select id from public.brain_pages) and case
    when project_id is not null then project_id in (select public.visible_projects())
    when client_id is not null then client_id in (select public.visible_clients())
    else true
  end);
alter policy brain_links_read on public.brain_links using (from_page in (select id from public.brain_pages) and to_page in (select id from public.brain_pages));
alter policy brain_summaries_read on public.brain_summaries using (page_id in (select id from public.brain_pages));
alter policy room_notes_read on public.room_notes using (
  client_id in (select public.visible_clients()) and (project_id is null or project_id in (select public.visible_projects())));
alter policy documents_read on public.documents using (
  office_id = (select public.my_office())
  and case when client_id is not null then client_id in (select public.visible_clients()) else (select public.my_role()) in ('admin', 'member') end);
alter policy search_docs_read on public.search_docs using (
  office_id = (select public.my_office()) and case
    when project_id is not null then project_id in (select public.visible_projects())
    when client_id is not null then client_id in (select public.visible_clients())
    when meeting_id is not null then meeting_id in (select public.visible_meetings())
    when kind in ('brain', 'document') then (select public.my_role()) in ('admin', 'member')
    else false
  end
);

-- Files: an admin reads those of their own office's people. A demo copy takes no uploads: what
-- strangers would leave there is nobody's to look after.
alter policy documents_read_own on storage.objects using (
  bucket_id = 'documents' and public.my_role() in ('admin', 'member') and (
    owner = auth.uid() or (public.is_admin() and exists (
      select 1 from public.people p where p.office_id = public.my_office() and p.id::text = (storage.foldername(objects.name))[1]))));
alter policy documents_upload on storage.objects with check (
  bucket_id = 'documents' and public.my_role() in ('admin', 'member') and not public.in_demo() and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------------------------------------
-- Changing: what named a record, a room, a page or a person by its id alone.

create or replace function public.create_client(client_name text, private boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into public.clients (office_id, name, is_private) values (public.my_office(), trim(client_name), private) returning id into cid;
  return cid;
end $$;

create or replace function public.delete_client(client uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() or not public.can_see_client(client) then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.clients where id = client;
end $$;

create or replace function public.assign_room(zone text, client uuid default null, project uuid default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() or (client is not null and not public.can_see_client(client)) or (project is not null and not public.can_see_project(project)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if client is null and project is null then
    delete from public.room_records where office_id = public.my_office() and zone_id = zone;
  else
    insert into public.room_records (office_id, zone_id, client_id, project_id) values (public.my_office(), zone, client, project)
      on conflict (office_id, zone_id) do update set client_id = excluded.client_id, project_id = excluded.project_id, since = now()
      where (room_records.client_id, room_records.project_id) is distinct from (excluded.client_id, excluded.project_id);
  end if;
end $$;

create or replace function public.set_client_lead(client uuid, person uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_change_important(client) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from public.people where id = person and office_id = public.my_office() and role in ('admin', 'member')) then
    raise exception 'a lead must be a member or admin' using errcode = '22023';
  end if;
  update public.client_team set is_lead = false where client_id = client and is_lead;
  insert into public.client_team (client_id, person_id, is_lead) values (client, person, true)
    on conflict (client_id, person_id) do update set is_lead = true;
end $$;

create or replace function public.set_client_team(client uuid, person uuid, on_team boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_change_important(client) then raise exception 'forbidden' using errcode = '42501'; end if;
  if on_team then
    if not exists (select 1 from public.people where id = person and office_id = public.my_office() and role in ('admin', 'member')) then
      raise exception 'guests join rooms, not teams' using errcode = '22023';
    end if;
    insert into public.client_team (client_id, person_id) values (client, person) on conflict do nothing;
  else
    delete from public.client_team where client_id = client and person_id = person;
  end if;
end $$;

create or replace function public.set_guest_room(person uuid, zone text, allowed boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from public.people where id = person and office_id = public.my_office() and role = 'guest') then
    raise exception 'only guests have room invites' using errcode = '22023';
  end if;
  if allowed then
    insert into public.guest_rooms (person_id, zone_id) values (person, zone) on conflict do nothing;
  else
    delete from public.guest_rooms where person_id = person and zone_id = zone;
  end if;
end $$;

create or replace function public.set_role(person uuid, new_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if new_role not in ('admin', 'member', 'guest') then raise exception 'bad role' using errcode = '22023'; end if;
  if not public.in_my_office(person) then raise exception 'no such person' using errcode = '22023'; end if;
  if new_role <> 'admin' and exists (select 1 from public.people where id = person and is_owner) then
    raise exception 'the owner stays an admin' using errcode = '42501';
  end if;
  if new_role <> 'admin' and not exists (select 1 from public.people where office_id = public.my_office() and role = 'admin' and id <> person) then
    raise exception 'this is the last admin: make someone else an admin first' using errcode = '42501';
  end if;
  update public.people set role = new_role where id = person;
  if new_role = 'guest' then
    delete from public.client_team where person_id = person;
    delete from public.project_team where person_id = person;
  else
    delete from public.guest_rooms where person_id = person;
  end if;
end $$;

create or replace function public.remove_person(person uuid) returns void
language plpgsql security definer set search_path = public as $$
declare gone public.people;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if person = auth.uid() then raise exception 'you cannot remove yourself' using errcode = '42501'; end if;
  select * into gone from public.people where id = person and office_id = public.my_office();
  if not found then raise exception 'no such person' using errcode = '22023'; end if;
  if gone.is_owner then raise exception 'the owner cannot be removed' using errcode = '42501'; end if;
  delete from public.invites where office_id = gone.office_id and email = lower(coalesce(gone.email, ''));
  delete from public.people where id = person;
end $$;

create or replace function public.people_directory() returns table (id uuid, name text, email text, role text, is_owner boolean, is_demo boolean)
language sql stable security definer set search_path = public as $$
  select id, name, case when public.is_admin() or id = auth.uid() then email end, role, is_owner, is_demo
  from public.people where office_id = public.my_office() order by name
$$;

create or replace function public.invite(email text, new_role text) returns void
language plpgsql security definer set search_path = public as $$
declare
  mail text := lower(trim(invite.email));
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  -- It would wait for a real person's next sign-in, and a copy is gone within the hour.
  if public.in_demo() then raise exception 'a demo office has no invites by email' using errcode = '22023'; end if;
  if new_role not in ('admin', 'member', 'guest') then raise exception 'bad role' using errcode = '22023'; end if;
  if mail is null or mail !~ '^[^\s@]+@[^\s@]+$' then raise exception 'that is not an email address' using errcode = '22023'; end if;
  if exists (select 1 from public.people p where p.office_id = public.my_office() and lower(p.email) = mail) then
    raise exception 'they are already in this office' using errcode = '22023';
  end if;
  -- Asked again, the role follows; the invite that names the owner stays an admin's.
  insert into public.invites (office_id, email, role, invited_by) values (public.my_office(), mail, new_role, auth.uid())
    on conflict on constraint invites_pkey
    do update set role = case when invites.is_owner then invites.role else excluded.role end, invited_by = excluded.invited_by;
end $$;

create or replace function public.cancel_invite(email text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.invites i where i.office_id = public.my_office() and i.email = lower(trim(cancel_invite.email));
end $$;

create or replace function public.claim_membership(display_name text default null) returns public.people
language plpgsql security definer set search_path = public as $$
declare
  me public.people;
  mail text := lower(coalesce(auth.jwt() ->> 'email', ''));
  inv public.invites;
  home uuid;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into me from public.people where id = auth.uid();
  if found then
    if public.my_office() is null then raise exception 'this demo has ended' using errcode = '42501'; end if;
    return me;
  end if;
  -- How this session signed in: anything but a password proves the person reads that inbox.
  if not exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end) m
    where m ->> 'method' in ('otp', 'magiclink', 'email/signup', 'invite', 'recovery', 'email_change', 'oauth')) then
    raise exception 'use the email link to join' using errcode = '42501';
  end if;
  -- Held until this claim is saved; whoever waited looks again.
  perform pg_advisory_xact_lock(hashtext('public.claim_membership'));
  select * into me from public.people where id = auth.uid();
  if found then return me; end if;
  -- Invited by two offices: the one they are to own, else the later invite.
  select i.* into inv from public.invites i join public.offices o on o.id = i.office_id
    where i.email = mail and o.kind = 'team' order by i.is_owner desc, i.created_at desc limit 1;
  if found then
    insert into public.people (id, office_id, name, email, role, is_owner)
      values (auth.uid(), inv.office_id, left(coalesce(nullif(trim(display_name), ''), split_part(mail, '@', 1)), 40), mail, inv.role,
              inv.is_owner and not exists (select 1 from public.people where office_id = inv.office_id and is_owner))
      returning * into me;
    delete from public.invites where office_id = inv.office_id and email = mail;
    return me;
  end if;
  -- A team's empty office with no named owner belongs to whoever signs in first (a team setting it up).
  select o.id into home from public.offices o
    where o.kind = 'team' and not exists (select 1 from public.people p where p.office_id = o.id and not p.is_demo)
      and not exists (select 1 from public.invites i where i.office_id = o.id and i.is_owner)
    order by o.created_at limit 1;
  if found then
    insert into public.people (id, office_id, name, email, role, is_owner)
      values (auth.uid(), home, left(coalesce(nullif(trim(display_name), ''), split_part(mail, '@', 1)), 40), mail, 'admin', true)
      returning * into me;
    return me;
  end if;
  raise exception 'not invited' using errcode = '42501';
end $$;

-- An admin places a topic of a meeting of their own office.
create or replace function public.assign_topic(topic uuid, client uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.meeting_topics;
  p jsonb;
  f jsonb;
  rid uuid;
  tc record;
begin
  select * into t from public.meeting_topics where id = topic for update;
  if not found or coalesce(public.my_role(), 'guest') = 'guest' or not public.can_see_client(client)
     or not (public.runs_meeting(t.meeting_id) or public.attended(t.meeting_id)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if t.client_id is not null then raise exception 'already placed' using errcode = '22023'; end if;
  update public.meeting_topics set client_id = client, assigned_by = auth.uid(), proposals = '[]'::jsonb where id = topic;
  insert into public.timeline (client_id, kind, text, actor_id, meeting_id)
    values (client, 'meeting', 'Meeting: ' || t.title, auth.uid(), t.meeting_id);
  for p in select * from jsonb_array_elements(t.proposals) loop
    f := coalesce(p -> 'fields', '{}'::jsonb);
    rid := null;
    if p ->> 'action' = 'create' then
      -- New promises belong to the client; new tasks go to its first project unless one is named.
      if p ->> 'target' = 'promise' then
        f := f || jsonb_build_object('client_id', client);
      elsif p ->> 'target' = 'task' and not f ? 'project_id' then
        f := f || jsonb_build_object('project_id', (select id from public.projects where client_id = client and not is_private order by name limit 1));
      end if;
    else
      -- An id the notes made up names no record: that proposal is dropped, not the whole topic.
      if coalesce(p ->> 'targetId', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then continue; end if;
      rid := (p ->> 'targetId')::uuid;
    end if;
    select * into tc from public.target_client(p ->> 'target', rid, f);
    if tc.client_id is distinct from client or not public.fields_ok(p ->> 'target', f, client) then continue; end if;
    insert into public.changes (client_id, target, action, target_id, fields, before, kind, summary, source, meeting_id, quote)
      values (client, p ->> 'target', p ->> 'action', rid, f,
              case when rid is null then null else public.row_of(p ->> 'target', rid) end,
              public.change_kind(p ->> 'target', p ->> 'action', f), p ->> 'summary', 'meeting', t.meeting_id, left(p ->> 'quote', 400));
  end loop;
end $$;

-- An owner is somebody of the record's own office, also when the server files the change.
drop function public.fields_ok(text, jsonb);
create function public.fields_ok(target text, fields jsonb, client uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if fields ->> 'due_date' is not null then
    if fields ->> 'due_date' !~ '^\d{4}-\d{2}-\d{2}$' then return false; end if;
    perform (fields ->> 'due_date')::date;
  end if;
  if fields ? 'status' and not coalesce(fields ->> 'status' = any (case target
      when 'client' then array['active', 'at_risk', 'paused', 'closed']
      when 'milestone' then array['upcoming', 'done', 'missed']
      when 'task' then array['todo', 'in_progress', 'blocked', 'done']
      when 'promise' then array['open', 'kept', 'broken'] else '{}'::text[] end), false) then return false; end if;
  if fields ->> 'owner_id' is not null and not exists (
      select 1 from public.people p join public.clients c on c.office_id = p.office_id
      where p.id = (fields ->> 'owner_id')::uuid and p.role <> 'guest' and c.id = fields_ok.client) then return false; end if;
  return true;
exception when data_exception then return false;
end $$;

create or replace function public.file_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare tc record;
begin
  select * into tc from public.target_client(new.target, case when new.action = 'create' then null else new.target_id end, new.fields);
  if tc.client_id is distinct from new.client_id then
    raise exception 'a change belongs to its record''s client' using errcode = '22023';
  end if;
  if not public.fields_ok(new.target, new.fields, new.client_id) then raise exception 'a value does not fit that record' using errcode = '22023'; end if;
  new.project_id := tc.project_id;
  if new.action = 'update' and new.status = 'pending' then
    new.fields := public.what_changes(new.target, new.target_id, new.fields);
    if new.fields = '{}'::jsonb then
      -- What a meeting said and the record already says needs nobody's decision.
      if new.source = 'meeting' then return null; end if;
      raise exception 'nothing would change: the record already says that' using errcode = '22023';
    end if;
    new.kind := public.change_kind(new.target, new.action, new.fields);
  end if;
  return new;
end $$;

create or replace function public.decide_change(change uuid, approve boolean, edited jsonb default null, new_summary text default null) returns public.changes
language plpgsql security definer set search_path = public as $$
declare
  ch public.changes;
  k text;
  outcome text;
begin
  select * into ch from public.changes where id = change for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if not public.can_approve(ch.client_id, ch.kind) or (ch.project_id is not null and not public.can_see_project(ch.project_id)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if ch.status <> 'pending' then raise exception 'not pending' using errcode = '22023'; end if;
  if approve and edited is not null and edited <> '{}'::jsonb then
    for k in select jsonb_object_keys(edited) loop
      if not ch.fields ? k or k in ('project_id', 'client_id') then raise exception 'cannot set %', k using errcode = '22023'; end if;
    end loop;
    if not public.fields_ok(ch.target, edited, ch.client_id) then raise exception 'a value does not fit that record' using errcode = '22023'; end if;
    update public.changes set fields = ch.fields || edited, edited_by = auth.uid(),
      summary = coalesce(nullif(trim(new_summary), ''), summary) where id = change returning * into ch;
  end if;
  outcome := case when not approve then 'rejected' when public.apply_change(ch, auth.uid()) then 'approved' else 'stale' end;
  update public.changes set status = outcome, decided_by = auth.uid(), decided_at = now() where id = change returning * into ch;
  return ch;
end $$;

-- The brain: a page with no client belongs to its office, and [[names]] mean pages of that office.
drop function public.refresh_all_links();
create function public.refresh_all_links(office uuid) returns void
language sql security definer set search_path = public as $$
  with want as (
    select distinct l.page_id as from_page, p.id as to_page
    from public.brain_lines l
    join public.brain_pages own on own.id = l.page_id and own.office_id = refresh_all_links.office
    cross join lateral regexp_matches(l.text, '\[\[([^\[\]]{1,120})\]\]', 'g') as m(g)
    join public.brain_pages p on p.office_id = own.office_id and lower(p.title) = lower(trim(m.g[1]))
    where not l.hidden and p.id <> l.page_id),
  gone as (
    delete from public.brain_links b using public.brain_pages own
    where own.id = b.from_page and own.office_id = refresh_all_links.office
      and not exists (select 1 from want w where w.from_page = b.from_page and w.to_page = b.to_page))
  insert into public.brain_links (from_page, to_page) select from_page, to_page from want on conflict do nothing;
$$;

create or replace function public.add_brain_line(page uuid, body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  p public.brain_pages;
  out_id uuid;
begin
  if coalesce(public.my_role(), 'guest') = 'guest' then raise exception 'forbidden: guests do not edit the brain' using errcode = '42501'; end if;
  select * into p from public.brain_pages where id = page and office_id = public.my_office();
  if p.id is null or not public.can_see_brain(p.client_id, p.project_id) then raise exception 'forbidden: no such page' using errcode = '42501'; end if;
  if char_length(trim(body)) = 0 then raise exception 'empty line' using errcode = '22023'; end if;
  insert into public.brain_lines (page_id, position, text, source_kind, client_id, project_id, author, edited_by, edited_at)
    values (page, coalesce((select max(position) + 1 from public.brain_lines where page_id = page), 0), trim(body), 'person', p.client_id, p.project_id, 'person', auth.uid(), now())
    returning id into out_id;
  update public.brain_pages set updated_at = now() where id = page;
  perform public.refresh_all_links(p.office_id);
  return out_id;
end $$;

create or replace function public.edit_brain_line(line uuid, body text) returns void
language plpgsql security definer set search_path = public as $$
declare l public.brain_lines;
begin
  if coalesce(public.my_role(), 'guest') = 'guest' then raise exception 'forbidden: guests do not edit the brain' using errcode = '42501'; end if;
  select * into l from public.brain_lines where id = line and not hidden;
  if l.id is null or not public.can_see_brain(l.client_id, l.project_id)
     or not exists (select 1 from public.brain_pages p where p.id = l.page_id and p.office_id = public.my_office() and public.can_see_brain(p.client_id, p.project_id)) then
    raise exception 'forbidden: no such line' using errcode = '42501';
  end if;
  if char_length(trim(body)) > 0 then
    update public.brain_lines set text = trim(body), author = 'person', edited_by = auth.uid(), edited_at = now() where id = line;
  elsif l.ai_key is not null then
    update public.brain_lines set hidden = true, author = 'person', edited_by = auth.uid(), edited_at = now() where id = line;
  else
    delete from public.brain_lines where id = line;
  end if;
  update public.brain_pages set updated_at = now() where id = l.page_id;
  perform public.refresh_all_links(public.my_office());
end $$;

-- ---------------------------------------------------------------------------------------------
-- The office server.

create or replace function public.closed_rooms(person uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(r.zone_id order by r.zone_id), '{}')
  from public.people me
  join public.room_records r on r.office_id = me.office_id
  left join public.projects p on p.id = r.project_id
  join public.clients c on c.id = coalesce(r.client_id, p.client_id)
  where me.id = person and me.role = 'member' and (
    (c.is_private and not exists (select 1 from public.client_team t where t.client_id = c.id and t.person_id = person))
    or (p.is_private and not exists (select 1 from public.project_team t where t.project_id = p.id and t.person_id = person)
        and not exists (select 1 from public.client_team t where t.client_id = c.id and t.person_id = person and t.is_lead)))
$$;

-- The counters are per office, so one office's work does not send the others to look again. A row
-- whose parent went with it finds no office; the parent's own row has counted then.
create or replace function public.bump_version() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  office uuid;
begin
  if r ? 'office_id' then office := (r ->> 'office_id')::uuid;
  elsif r ->> 'client_id' is not null then select c.office_id into office from public.clients c where c.id = (r ->> 'client_id')::uuid;
  elsif r ->> 'project_id' is not null then
    select c.office_id into office from public.projects p join public.clients c on c.id = p.client_id where p.id = (r ->> 'project_id')::uuid;
  elsif r ->> 'meeting_id' is not null then select m.office_id into office from public.meetings m where m.id = (r ->> 'meeting_id')::uuid;
  elsif r ->> 'page_id' is not null then select b.office_id into office from public.brain_pages b where b.id = (r ->> 'page_id')::uuid;
  end if;
  update public.data_versions set v = v + 1 where office_id = office and name = tg_argv[0];
  return null;
end $$;
do $$
declare t text;
begin
  foreach t in array array['clients', 'projects', 'client_team', 'project_team', 'milestones', 'tasks', 'promises',
    'timeline', 'changes', 'meetings', 'meeting_topics', 'room_notes', 'documents', 'brain_pages', 'brain_lines'] loop
    execute format('drop trigger %I on public.%I', t || '_version', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.bump_version(%L)',
      t || '_version', t, case when t like 'brain%' then 'brain' else 'records' end);
  end loop;
end $$;
drop trigger people_version on public.people;
create trigger people_version after insert or delete or update of name, role, is_owner on public.people
  for each row execute function public.bump_version('records');

-- Functions run for signed-in people only, and some for the server alone.
revoke execute on function public.my_office(), public.in_demo(), public.in_my_office(uuid), public.runs_meeting(uuid) from public, anon;
grant execute on function public.my_office(), public.in_demo(), public.in_my_office(uuid), public.runs_meeting(uuid) to authenticated;
revoke execute on function public.open_office(), public.fields_ok(text, jsonb, uuid), public.refresh_all_links(uuid) from public, anon, authenticated;
