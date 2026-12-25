-- M4 · Rooms are records (PRODUCT.md "The idea: rooms are records", "Records and approvals").
--
-- Clients (status, a contact, promises) -> projects -> tasks and milestones. A room is assigned to
-- a client or a project by an admin, and shows it on its wall. Every change to a record is a
-- proposed change; whoever may approve it (Q45/Q46) applies it, and an approved change writes a
-- line on the client's timeline. A person who may approve their own change applies it at once.

alter table public.clients
  add column contact_name text check (char_length(contact_name) <= 80),
  add column contact_role text check (char_length(contact_role) <= 80),
  add column contact_email text check (char_length(contact_email) <= 120);

create table public.milestones (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  due_date date,
  status text not null default 'upcoming' check (status in ('upcoming', 'done', 'missed')),
  created_at timestamptz not null default now()
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  owner_id uuid references public.people (id) on delete set null,
  due_date date,
  status text not null default 'todo' check (status in ('todo', 'in_progress', 'blocked', 'done')),
  note text check (char_length(note) <= 500),
  created_at timestamptz not null default now()
);

-- What the team promised the client.
create table public.promises (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  text text not null check (char_length(text) between 1 and 300),
  owner_id uuid references public.people (id) on delete set null,
  due_date date,
  status text not null default 'open' check (status in ('open', 'kept', 'broken')),
  created_at timestamptz not null default now()
);

-- Which client or project each room is (Q14: assigned by hand).
create table public.room_records (
  zone_id text primary key check (char_length(zone_id) between 1 and 80),
  client_id uuid references public.clients (id) on delete cascade,
  project_id uuid references public.projects (id) on delete cascade,
  check ((client_id is null) <> (project_id is null))
);

-- Proposed changes: from a person now, from meetings and the AI later (M5, M8).
create table public.changes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  target text not null check (target in ('client', 'project', 'milestone', 'task', 'promise')),
  action text not null check (action in ('create', 'update', 'delete')),
  target_id uuid,
  fields jsonb not null default '{}'::jsonb,
  before jsonb,
  kind text not null check (kind in ('everyday', 'important')),
  summary text not null check (char_length(summary) between 1 and 300),
  source text not null default 'person' check (source in ('person', 'meeting', 'ai')),
  proposed_by uuid references public.people (id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'stale')),
  decided_by uuid references public.people (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index changes_client_pending on public.changes (client_id) where status = 'pending';

-- The client's timeline: approved changes now, meetings from M5.
create table public.timeline (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  project_id uuid references public.projects (id) on delete set null,
  kind text not null check (kind in ('change', 'meeting', 'note')),
  text text not null check (char_length(text) between 1 and 300),
  change_id uuid references public.changes (id) on delete set null,
  actor_id uuid references public.people (id) on delete set null,
  at timestamptz not null default now()
);
create index timeline_client_at on public.timeline (client_id, at desc);

-- ---------------------------------------------------------------------------------------------
-- Reading: what you see follows the client you may see.

alter table public.milestones enable row level security;
alter table public.tasks enable row level security;
alter table public.promises enable row level security;
alter table public.room_records enable row level security;
alter table public.changes enable row level security;
alter table public.timeline enable row level security;

create policy milestones_read on public.milestones for select to authenticated using (public.can_see_project(project_id));
create policy tasks_read on public.tasks for select to authenticated using (public.can_see_project(project_id));
create policy promises_read on public.promises for select to authenticated using (public.can_see_client(client_id));
-- Everyone in the office (guests too) knows which room is whose; the record behind it stays private.
create policy room_records_read on public.room_records for select to authenticated using (public.my_role() is not null);
create policy changes_read on public.changes for select to authenticated using (public.can_see_client(client_id));
create policy timeline_read on public.timeline for select to authenticated using (public.can_see_client(client_id));

revoke all on public.milestones, public.tasks, public.promises, public.room_records, public.changes, public.timeline from anon, authenticated;
grant select on public.milestones, public.tasks, public.promises, public.room_records, public.changes, public.timeline to authenticated;

-- ---------------------------------------------------------------------------------------------
-- The rules for a change.

-- Q46: dates and milestones, client status and team, and any deletion are important; the rest
-- (task status, notes, promises, reassigning, new tasks) is everyday. Mirrored in
-- packages/shared/src/records (changeKind) for the UI; this one decides.
create function public.change_kind(target text, action text, fields jsonb) returns text
language sql immutable as $$
  select case
    when action = 'delete' then 'important'
    when target in ('milestone', 'project') then 'important'
    when target = 'client' then 'important'
    when fields ? 'due_date' then 'important'
    else 'everyday'
  end
$$;

create function public.can_approve(cid uuid, kind text) returns boolean
language sql stable security definer set search_path = public as $$
  select case kind when 'important' then public.can_change_important(cid) else public.can_change_everyday(cid) end
$$;

-- Which client a target belongs to (and its project, for the timeline).
create function public.target_client(target text, target_id uuid, fields jsonb, out client_id uuid, out project_id uuid)
language plpgsql stable security definer set search_path = public as $$
begin
  case target
    when 'client' then client_id := target_id;
    when 'project' then
      select p.client_id, p.id into client_id, project_id from public.projects p where p.id = target_id;
    when 'milestone', 'task' then
      project_id := coalesce(
        case when target = 'milestone' then (select m.project_id from public.milestones m where m.id = target_id)
             else (select t.project_id from public.tasks t where t.id = target_id) end,
        nullif(fields ->> 'project_id', '')::uuid);
      select p.client_id into client_id from public.projects p where p.id = project_id;
    when 'promise' then
      client_id := coalesce((select pr.client_id from public.promises pr where pr.id = target_id), nullif(fields ->> 'client_id', '')::uuid);
  end case;
end $$;

-- The fields each target may change, and only those.
create function public.allowed_fields(target text) returns text[]
language sql immutable as $$
  select case target
    when 'client' then array['status', 'contact_name', 'contact_role', 'contact_email']
    when 'project' then array['name']
    when 'milestone' then array['project_id', 'name', 'due_date', 'status']
    when 'task' then array['project_id', 'title', 'owner_id', 'due_date', 'status', 'note']
    when 'promise' then array['client_id', 'text', 'owner_id', 'due_date', 'status']
  end
$$;

create function public.row_of(target text, target_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  case target
    when 'client' then select to_jsonb(c) into r from public.clients c where c.id = target_id;
    when 'project' then select to_jsonb(p) into r from public.projects p where p.id = target_id;
    when 'milestone' then select to_jsonb(m) into r from public.milestones m where m.id = target_id;
    when 'task' then select to_jsonb(t) into r from public.tasks t where t.id = target_id;
    when 'promise' then select to_jsonb(p) into r from public.promises p where p.id = target_id;
  end case;
  return r;
end $$;

-- Apply a change (no permission check here: callers check). Returns false when the record moved
-- on since the change was proposed (stale) or is gone.
create function public.apply_change(ch public.changes, actor uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  now_row jsonb;
  k text;
  pid uuid;
  new_id uuid;
begin
  if ch.action <> 'create' then
    now_row := public.row_of(ch.target, ch.target_id);
    if now_row is null then return false; end if;
    -- Stale: a field this change sets is no longer what it was when proposed.
    if ch.before is not null then
      for k in select jsonb_object_keys(ch.fields) loop
        if (now_row -> k) is distinct from (ch.before -> k) then return false; end if;
      end loop;
    end if;
  end if;

  if ch.action = 'delete' then
    execute format('delete from public.%I where id = $1', case ch.target when 'client' then 'clients' when 'project' then 'projects'
      when 'milestone' then 'milestones' when 'task' then 'tasks' else 'promises' end) using ch.target_id;
  elsif ch.action = 'update' then
    case ch.target
      when 'client' then
        update public.clients set
          status = coalesce(ch.fields ->> 'status', status),
          contact_name = case when ch.fields ? 'contact_name' then ch.fields ->> 'contact_name' else contact_name end,
          contact_role = case when ch.fields ? 'contact_role' then ch.fields ->> 'contact_role' else contact_role end,
          contact_email = case when ch.fields ? 'contact_email' then ch.fields ->> 'contact_email' else contact_email end
        where id = ch.target_id;
      when 'project' then
        update public.projects set name = coalesce(ch.fields ->> 'name', name) where id = ch.target_id;
      when 'milestone' then
        update public.milestones set
          name = coalesce(ch.fields ->> 'name', name),
          due_date = case when ch.fields ? 'due_date' then (ch.fields ->> 'due_date')::date else due_date end,
          status = coalesce(ch.fields ->> 'status', status)
        where id = ch.target_id;
      when 'task' then
        update public.tasks set
          title = coalesce(ch.fields ->> 'title', title),
          owner_id = case when ch.fields ? 'owner_id' then (ch.fields ->> 'owner_id')::uuid else owner_id end,
          due_date = case when ch.fields ? 'due_date' then (ch.fields ->> 'due_date')::date else due_date end,
          status = coalesce(ch.fields ->> 'status', status),
          note = case when ch.fields ? 'note' then ch.fields ->> 'note' else note end
        where id = ch.target_id;
      when 'promise' then
        update public.promises set
          text = coalesce(ch.fields ->> 'text', text),
          owner_id = case when ch.fields ? 'owner_id' then (ch.fields ->> 'owner_id')::uuid else owner_id end,
          due_date = case when ch.fields ? 'due_date' then (ch.fields ->> 'due_date')::date else due_date end,
          status = coalesce(ch.fields ->> 'status', status)
        where id = ch.target_id;
    end case;
  else
    case ch.target
      when 'milestone' then
        insert into public.milestones (project_id, name, due_date, status)
          values ((ch.fields ->> 'project_id')::uuid, ch.fields ->> 'name', (ch.fields ->> 'due_date')::date,
                  coalesce(ch.fields ->> 'status', 'upcoming')) returning id into new_id;
      when 'task' then
        insert into public.tasks (project_id, title, owner_id, due_date, status, note)
          values ((ch.fields ->> 'project_id')::uuid, ch.fields ->> 'title', (ch.fields ->> 'owner_id')::uuid,
                  (ch.fields ->> 'due_date')::date, coalesce(ch.fields ->> 'status', 'todo'), ch.fields ->> 'note') returning id into new_id;
      when 'promise' then
        insert into public.promises (client_id, text, owner_id, due_date, status)
          values ((ch.fields ->> 'client_id')::uuid, ch.fields ->> 'text', (ch.fields ->> 'owner_id')::uuid,
                  (ch.fields ->> 'due_date')::date, coalesce(ch.fields ->> 'status', 'open')) returning id into new_id;
      else
        raise exception 'cannot create a %', ch.target using errcode = '22023';
    end case;
    update public.changes set target_id = new_id where id = ch.id;
  end if;

  select tc.project_id into pid from public.target_client(ch.target, coalesce(ch.target_id, new_id), ch.fields) tc;
  insert into public.timeline (client_id, project_id, kind, text, change_id, actor_id)
    values (ch.client_id, pid, 'change', ch.summary, ch.id, actor);
  return true;
end $$;

-- Propose a change. Anyone who may see the client (not guests) may propose; when you may also
-- approve it, it applies at once. Returns the change row.
create function public.propose_change(target text, action text, target_id uuid, fields jsonb, summary text)
returns public.changes
language plpgsql security definer set search_path = public as $$
declare
  ch public.changes;
  cid uuid;
  k text;
  kind text;
begin
  if public.my_role() is null or public.my_role() = 'guest' then raise exception 'forbidden' using errcode = '42501'; end if;
  if target not in ('client', 'project', 'milestone', 'task', 'promise') or action not in ('create', 'update', 'delete') then
    raise exception 'bad change' using errcode = '22023';
  end if;
  if action <> 'create' and target_id is null then raise exception 'which record?' using errcode = '22023'; end if;
  fields := coalesce(fields, '{}'::jsonb);
  for k in select jsonb_object_keys(fields) loop
    if not k = any (public.allowed_fields(target)) then raise exception 'cannot set %', k using errcode = '22023'; end if;
  end loop;
  select tc.client_id into cid from public.target_client(target, target_id, fields) tc;
  if cid is null or not public.can_see_client(cid) then raise exception 'forbidden' using errcode = '42501'; end if;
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

-- Approve or reject a pending change (Q45/Q46).
create function public.decide_change(change uuid, approve boolean) returns public.changes
language plpgsql security definer set search_path = public as $$
declare ch public.changes;
begin
  select * into ch from public.changes where id = change for update;
  if not found or ch.status <> 'pending' then raise exception 'not pending' using errcode = '22023'; end if;
  if not public.can_approve(ch.client_id, ch.kind) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not approve then
    update public.changes set status = 'rejected', decided_by = auth.uid(), decided_at = now() where id = change returning * into ch;
  elsif public.apply_change(ch, auth.uid()) then
    update public.changes set status = 'approved', decided_by = auth.uid(), decided_at = now() where id = change returning * into ch;
  else
    update public.changes set status = 'stale', decided_by = auth.uid(), decided_at = now() where id = change returning * into ch;
  end if;
  return ch;
end $$;

-- Admins give rooms to clients or projects (Q14); null for both clears the room.
create function public.assign_room(zone text, client uuid default null, project uuid default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if client is null and project is null then
    delete from public.room_records where zone_id = zone;
  else
    insert into public.room_records (zone_id, client_id, project_id) values (zone, client, project)
      on conflict (zone_id) do update set client_id = excluded.client_id, project_id = excluded.project_id;
  end if;
end $$;

-- Admins add projects to a client.
create function public.create_project(client uuid, project_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  if not public.can_change_important(client) then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into public.projects (client_id, name) values (client, trim(project_name)) returning id into pid;
  insert into public.timeline (client_id, project_id, kind, text, actor_id) values (client, pid, 'change', 'New project: ' || trim(project_name), auth.uid());
  return pid;
end $$;

-- Internal helpers are not callable from outside.
revoke execute on function public.apply_change(public.changes, uuid) from public, anon, authenticated;
revoke execute on function public.row_of(text, uuid) from public, anon, authenticated;
revoke execute on function public.target_client(text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.change_kind(text, text, jsonb), public.can_approve(uuid, text), public.allowed_fields(text),
  public.propose_change(text, text, uuid, jsonb, text), public.decide_change(uuid, boolean),
  public.assign_room(text, uuid, uuid), public.create_project(uuid, text) to authenticated;
revoke execute on function public.change_kind(text, text, jsonb), public.can_approve(uuid, text), public.allowed_fields(text),
  public.propose_change(text, text, uuid, jsonb, text), public.decide_change(uuid, boolean),
  public.assign_room(text, uuid, uuid), public.create_project(uuid, text) from public, anon;
