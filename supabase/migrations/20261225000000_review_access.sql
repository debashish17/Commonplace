-- After the independent review (docs/rethink/REVIEW.md): the holes found in who may see and change
-- what, closed here in one place. Each has a test in apps/server/src/access/review.test.ts.

-- ---------------------------------------------------------------------------------------------
-- Changes. S1: a new record named an existing one's id, was checked against that record's client,
-- and landed in another client. S4: a private project's history followed only its client.

alter table public.changes
  add column project_id uuid references public.projects (id) on delete set null,
  add column edited_by uuid references public.people (id) on delete set null,
  -- The words a proposal came from (a line of the meeting, or what was asked of Ada), shown to
  -- whoever decides it.
  add column quote text check (char_length(quote) <= 400);
update public.changes ch set project_id = (select tc.project_id from public.target_client(ch.target, ch.target_id, ch.fields) tc);

-- Values the records can hold: a real date, a status of that kind of record, somebody on the team.
-- Checked when a change is proposed, so nobody approves a change that cannot be saved.
create function public.fields_ok(target text, fields jsonb) returns boolean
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
  if fields ->> 'owner_id' is not null
     and not exists (select 1 from public.people where id = (fields ->> 'owner_id')::uuid and role <> 'guest') then return false; end if;
  return true;
exception when data_exception then return false;
end $$;

-- Whoever writes a change (a person, a meeting, the AI), it is filed under its record's own client.
create function public.file_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare tc record;
begin
  select * into tc from public.target_client(new.target, case when new.action = 'create' then null else new.target_id end, new.fields);
  if tc.client_id is distinct from new.client_id then
    raise exception 'a change belongs to its record''s client' using errcode = '22023';
  end if;
  if not public.fields_ok(new.target, new.fields) then raise exception 'a value does not fit that record' using errcode = '22023'; end if;
  new.project_id := tc.project_id;
  return new;
end $$;
create trigger changes_filed before insert on public.changes for each row execute function public.file_change();

-- The one check for a proposed change, by a person or by the AI for a person.
create function public.check_change(target text, action text, target_id uuid, fields jsonb, out client_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare
  k text;
  tc record;
begin
  if coalesce(public.my_role(), 'guest') = 'guest' then raise exception 'forbidden' using errcode = '42501'; end if;
  if target not in ('client', 'project', 'milestone', 'task', 'promise') or action not in ('create', 'update', 'delete') then
    raise exception 'bad change' using errcode = '22023';
  end if;
  if action = 'create' and target_id is not null then raise exception 'a new record has no id yet' using errcode = '22023'; end if;
  if action <> 'create' and target_id is null then raise exception 'which record?' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(fields) loop
    if not k = any (public.allowed_fields(target)) then raise exception 'cannot set %', k using errcode = '22023'; end if;
    if action <> 'create' and k in ('project_id', 'client_id') then
      raise exception 'a record stays with its project and client' using errcode = '22023';
    end if;
  end loop;
  select * into tc from public.target_client(target, target_id, fields);
  if tc.client_id is null or not public.can_see_client(tc.client_id)
     or (tc.project_id is not null and not public.can_see_project(tc.project_id)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if target = 'project' and action = 'delete' and exists (select 1 from public.projects p where p.id = tc.project_id and p.is_private) then
    raise exception 'open a private project to the team before deleting it' using errcode = '22023';
  end if;
  client_id := tc.client_id;
end $$;

create or replace function public.propose_change(target text, action text, target_id uuid, fields jsonb, summary text)
returns public.changes
language plpgsql security definer set search_path = public as $$
declare
  ch public.changes;
  cid uuid;
  kind text;
begin
  fields := coalesce(fields, '{}'::jsonb);
  cid := public.check_change(target, action, target_id, fields);
  kind := public.change_kind(target, action, fields);
  insert into public.changes (client_id, target, action, target_id, fields, before, kind, summary, proposed_by)
    values (cid, target, action, target_id, fields,
            case when action = 'create' then null else public.row_of(target, target_id) end,
            kind, trim(summary), auth.uid())
    returning * into ch;
  if public.can_approve(cid, kind) then
    if public.apply_change(ch, auth.uid()) then
      update public.changes set status = 'approved', decided_by = auth.uid(), decided_at = now() where id = ch.id returning * into ch;
    else
      update public.changes set status = 'stale', decided_at = now() where id = ch.id returning * into ch;
    end if;
  end if;
  return ch;
end $$;

drop function public.propose_ai_change(text, text, uuid, jsonb, text);
create function public.propose_ai_change(target text, action text, target_id uuid, fields jsonb, summary text, quote text default null)
returns public.changes
language plpgsql security definer set search_path = public as $$
declare
  ch public.changes;
  cid uuid;
begin
  if target not in ('milestone', 'task', 'promise') or action not in ('create', 'update') then
    raise exception 'the AI may only add or update milestones, tasks and promises' using errcode = '22023';
  end if;
  fields := coalesce(fields, '{}'::jsonb);
  cid := public.check_change(target, action, target_id, fields);
  insert into public.changes (client_id, target, action, target_id, fields, before, kind, summary, source, proposed_by, quote)
    values (cid, target, action, target_id, fields,
            case when action = 'create' then null else public.row_of(target, target_id) end,
            public.change_kind(target, action, fields), trim(summary), 'ai', auth.uid(), left(quote, 400))
    returning * into ch;
  return ch;
end $$;

-- Approve or reject; an approver may correct the values first ("Edit first"), never which record
-- or which fields, so the kind of change, and who may approve it, stays the same.
drop function public.decide_change(uuid, boolean);
create function public.decide_change(change uuid, approve boolean, edited jsonb default null, new_summary text default null)
returns public.changes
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
    if not public.fields_ok(ch.target, edited) then raise exception 'a value does not fit that record' using errcode = '22023'; end if;
    update public.changes set fields = ch.fields || edited, edited_by = auth.uid(),
      summary = coalesce(nullif(trim(new_summary), ''), summary) where id = change returning * into ch;
  end if;
  outcome := case when not approve then 'rejected' when public.apply_change(ch, auth.uid()) then 'approved' else 'stale' end;
  update public.changes set status = outcome, decided_by = auth.uid(), decided_at = now() where id = change returning * into ch;
  return ch;
end $$;

drop policy changes_read on public.changes;
create policy changes_read on public.changes for select to authenticated
  using (public.can_see_client(client_id) and (project_id is null or public.can_see_project(project_id)));
drop policy timeline_read on public.timeline;
create policy timeline_read on public.timeline for select to authenticated
  using (public.can_see_client(client_id) and (project_id is null or public.can_see_project(project_id)));

-- ---------------------------------------------------------------------------------------------
-- Meetings. S5: a meeting about two clients showed its whole summary to anyone who may see one of
-- them, and its whole transcript to either Lead. S16: topics nobody placed were open to every member.

create function public.can_see_topic(cid uuid, pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select cid is not null and public.can_see_client(cid) and (pid is null or public.can_see_project(pid))
$$;

-- You were there, you run the office, or you may see everything the meeting was about.
create function public.sees_whole_meeting(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or public.attended(mid) or (
    exists (select 1 from public.meeting_topics t where t.meeting_id = mid)
    and not exists (select 1 from public.meeting_topics t where t.meeting_id = mid and not public.can_see_topic(t.client_id, t.project_id)))
$$;

create or replace function public.can_see_meeting(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or public.attended(mid) or exists (
    select 1 from public.meeting_topics t where t.meeting_id = mid and public.can_see_topic(t.client_id, t.project_id))
$$;

create or replace function public.can_read_transcript(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or public.attended(mid) or (public.sees_whole_meeting(mid) and exists (
    select 1 from public.meeting_topics t where t.meeting_id = mid and public.leads_client(t.client_id)))
$$;

-- The summary of the whole meeting moves to its own table, with its own rule.
create table public.meeting_summaries (
  meeting_id uuid primary key references public.meetings (id) on delete cascade,
  text text not null check (char_length(text) between 1 and 2000)
);
insert into public.meeting_summaries (meeting_id, text) select id, summary from public.meetings where char_length(summary) > 0;
alter table public.meetings drop column summary;
alter table public.meeting_summaries enable row level security;
create policy meeting_summaries_read on public.meeting_summaries for select to authenticated using (public.sees_whole_meeting(meeting_id));
revoke all on public.meeting_summaries from anon, authenticated;
grant select on public.meeting_summaries to authenticated;

drop policy meeting_topics_read on public.meeting_topics;
create policy meeting_topics_read on public.meeting_topics for select to authenticated
  using (public.is_admin() or public.attended(meeting_id) or public.can_see_topic(client_id, project_id));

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
     or not (public.is_admin() or public.attended(t.meeting_id)) then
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
    if tc.client_id is distinct from client or not public.fields_ok(p ->> 'target', f) then continue; end if;
    insert into public.changes (client_id, target, action, target_id, fields, before, kind, summary, source, meeting_id, quote)
      values (client, p ->> 'target', p ->> 'action', rid, f,
              case when rid is null then null else public.row_of(p ->> 'target', rid) end,
              public.change_kind(p ->> 'target', p ->> 'action', f), p ->> 'summary', 'meeting', t.meeting_id, left(p ->> 'quote', 400));
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------
-- The brain. S4: lines and room notes about a private project follow the project. R10: an AI line
-- somebody removed stays, hidden, so the writer does not bring it back.

alter table public.brain_lines
  add column project_id uuid references public.projects (id) on delete cascade,
  add column hidden boolean not null default false;
alter table public.room_notes add column project_id uuid references public.projects (id) on delete cascade;

drop policy brain_lines_read on public.brain_lines;
create policy brain_lines_read on public.brain_lines for select to authenticated using (
  not hidden and public.can_see_brain(client_id, project_id)
  and exists (select 1 from public.brain_pages p where p.id = page_id and public.can_see_brain(p.client_id, p.project_id)));
drop policy room_notes_read on public.room_notes;
create policy room_notes_read on public.room_notes for select to authenticated using (public.can_see_brain(client_id, project_id));

-- All [[Title]] links at once: only the difference is written.
create function public.refresh_all_links() returns void
language sql security definer set search_path = public as $$
  with want as (
    select distinct l.page_id as from_page, p.id as to_page
    from public.brain_lines l
    cross join lateral regexp_matches(l.text, '\[\[([^\[\]]{1,120})\]\]', 'g') as m(g)
    join public.brain_pages p on lower(p.title) = lower(trim(m.g[1]))
    where not l.hidden and p.id <> l.page_id),
  gone as (
    delete from public.brain_links b
    where not exists (select 1 from want w where w.from_page = b.from_page and w.to_page = b.to_page))
  insert into public.brain_links (from_page, to_page) select from_page, to_page from want on conflict do nothing;
$$;

create or replace function public.edit_brain_line(line uuid, body text) returns void
language plpgsql security definer set search_path = public as $$
declare l public.brain_lines;
begin
  if coalesce(public.my_role(), 'guest') = 'guest' then raise exception 'forbidden: guests do not edit the brain' using errcode = '42501'; end if;
  select * into l from public.brain_lines where id = line and not hidden;
  if l.id is null or not public.can_see_brain(l.client_id, l.project_id)
     or not exists (select 1 from public.brain_pages p where p.id = l.page_id and public.can_see_brain(p.client_id, p.project_id)) then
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
  perform public.refresh_all_links();
end $$;

create or replace function public.add_brain_line(page uuid, body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  p public.brain_pages;
  out_id uuid;
begin
  if coalesce(public.my_role(), 'guest') = 'guest' then raise exception 'forbidden: guests do not edit the brain' using errcode = '42501'; end if;
  select * into p from public.brain_pages where id = page;
  if p.id is null or not public.can_see_brain(p.client_id, p.project_id) then raise exception 'forbidden: no such page' using errcode = '42501'; end if;
  if char_length(trim(body)) = 0 then raise exception 'empty line' using errcode = '22023'; end if;
  insert into public.brain_lines (page_id, position, text, source_kind, client_id, project_id, author, edited_by, edited_at)
    values (page, coalesce((select max(position) + 1 from public.brain_lines where page_id = page), 0), trim(body), 'person', p.client_id, p.project_id, 'person', auth.uid(), now())
    returning id into out_id;
  update public.brain_pages set updated_at = now() where id = page;
  perform public.refresh_all_links();
  return out_id;
end $$;
drop function public.refresh_links(uuid);

-- ---------------------------------------------------------------------------------------------
-- People. S10: nobody could be removed. S11: the last admin could step down. S12: an invited
-- address could be claimed by a password sign-up that never opened its inbox, and on a public
-- server the first visitor would own the office.

-- An owner invite names who will own the office (the server writes it from OWNER_EMAIL).
alter table public.invites add column is_owner boolean not null default false;

create or replace function public.claim_membership(display_name text default null)
returns public.people
language plpgsql security definer set search_path = public as $$
declare
  me public.people;
  mail text := lower(coalesce(auth.jwt() ->> 'email', ''));
  inv public.invites;
  owned boolean;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into me from public.people where id = auth.uid();
  if found then return me; end if;
  -- How this session signed in: anything but a password proves the person reads that inbox.
  if not exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end) m
    where m ->> 'method' in ('otp', 'magiclink', 'email/signup', 'invite', 'recovery', 'email_change', 'oauth')) then
    raise exception 'use the email link to join' using errcode = '42501';
  end if;
  select exists (select 1 from public.people where is_owner) into owned;
  select * into inv from public.invites where email = mail;
  if found then
    insert into public.people (id, name, email, role, is_owner)
      values (auth.uid(), left(coalesce(nullif(trim(display_name), ''), split_part(mail, '@', 1)), 40), mail, inv.role, inv.is_owner and not owned)
      returning * into me;
    delete from public.invites where email = mail;
    return me;
  end if;
  -- An empty office with no named owner belongs to whoever signs in first (a team setting it up).
  if not exists (select 1 from public.people where not is_demo) and not exists (select 1 from public.invites i where i.is_owner) then
    insert into public.people (id, name, email, role, is_owner)
      values (auth.uid(), left(coalesce(nullif(trim(display_name), ''), split_part(mail, '@', 1)), 40), mail, 'admin', true)
      returning * into me;
    return me;
  end if;
  raise exception 'not invited' using errcode = '42501';
end $$;

create or replace function public.set_role(person uuid, new_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if new_role not in ('admin', 'member', 'guest') then raise exception 'bad role' using errcode = '22023'; end if;
  if new_role <> 'admin' and exists (select 1 from public.people where id = person and is_owner) then
    raise exception 'the owner stays an admin' using errcode = '42501';
  end if;
  if new_role <> 'admin' and not exists (select 1 from public.people where role = 'admin' and id <> person) then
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

-- Their teams and room invites go with them; their tasks and promises stay, without an owner.
create function public.remove_person(person uuid) returns void
language plpgsql security definer set search_path = public as $$
declare gone public.people;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if person = auth.uid() then raise exception 'you cannot remove yourself' using errcode = '42501'; end if;
  select * into gone from public.people where id = person;
  if not found then raise exception 'no such person' using errcode = '22023'; end if;
  if gone.is_owner then raise exception 'the owner cannot be removed' using errcode = '42501'; end if;
  delete from public.invites where email = lower(coalesce(gone.email, ''));
  delete from public.people where id = person;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Rooms. S2/S3 (Q48): a private client's room, its calls and its chat are locked to everyone who
-- may not see that client. The office server asks this for each person.

create function public.closed_rooms(person uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(r.zone_id order by r.zone_id), '{}')
  from public.room_records r
  left join public.projects p on p.id = r.project_id
  join public.clients c on c.id = coalesce(r.client_id, p.client_id)
  where exists (select 1 from public.people me where me.id = person and me.role = 'member') and (
    (c.is_private and not exists (select 1 from public.client_team t where t.client_id = c.id and t.person_id = person))
    or (p.is_private and not exists (select 1 from public.project_team t where t.project_id = p.id and t.person_id = person)
        and not exists (select 1 from public.client_team t where t.client_id = c.id and t.person_id = person and t.is_lead)))
$$;

-- S9: a changed role, team, room or invite reaches people already in the office.
create function public.tell_access_changed() returns trigger
language plpgsql as $$ begin perform pg_notify('office_access', ''); return null; end $$;
create trigger people_tell after update of role, name or delete on public.people for each statement execute function public.tell_access_changed();
create trigger client_team_tell after insert or update or delete on public.client_team for each statement execute function public.tell_access_changed();
create trigger project_team_tell after insert or update or delete on public.project_team for each statement execute function public.tell_access_changed();
create trigger clients_tell after update of is_private on public.clients for each statement execute function public.tell_access_changed();
create trigger projects_tell after update of is_private on public.projects for each statement execute function public.tell_access_changed();
create trigger room_records_tell after insert or update or delete on public.room_records for each statement execute function public.tell_access_changed();
create trigger guest_rooms_tell after insert or update or delete on public.guest_rooms for each statement execute function public.tell_access_changed();

-- ---------------------------------------------------------------------------------------------
-- S15: later tables took back only writes; take back everything and grant the reads.
revoke all on public.search_docs, public.brain_pages, public.brain_lines, public.brain_links, public.room_notes,
  public.documents, public.office_settings from anon, authenticated;
grant select on public.search_docs, public.brain_pages, public.brain_lines, public.brain_links, public.room_notes,
  public.documents, public.office_settings to authenticated;
drop policy office_settings_read on public.office_settings;
create policy office_settings_read on public.office_settings for select to authenticated using (public.my_role() is not null);

revoke execute on function
  public.fields_ok(text, jsonb), public.file_change(), public.check_change(text, text, uuid, jsonb), public.refresh_all_links(), public.closed_rooms(uuid),
  public.tell_access_changed()
from public, anon, authenticated;
revoke execute on function
  public.decide_change(uuid, boolean, jsonb, text), public.propose_ai_change(text, text, uuid, jsonb, text, text),
  public.can_see_topic(uuid, uuid), public.sees_whole_meeting(uuid), public.remove_person(uuid)
from public, anon;
grant execute on function
  public.decide_change(uuid, boolean, jsonb, text), public.propose_ai_change(text, text, uuid, jsonb, text, text),
  public.can_see_topic(uuid, uuid), public.sees_whole_meeting(uuid), public.remove_person(uuid)
to authenticated;
