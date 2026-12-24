-- M3 · Roles, sign-in and access (docs/rethink/PRODUCT.md "Roles and access", Q44–Q50).
--
-- One office per deployment. People have one office role (admin, member or guest); being a Lead
-- is per client or project. Tables are read through row-level security; every change goes
-- through a function below that checks who is asking (auth.uid()), so the rules live here once.

create table public.people (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  email text,
  role text not null default 'member' check (role in ('admin', 'member', 'guest')),
  is_owner boolean not null default false,
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

-- Who may sign in, and as what, before they have a row in people.
create table public.invites (
  email text primary key check (email = lower(email)),
  role text not null check (role in ('admin', 'member', 'guest')),
  invited_by uuid references public.people (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  status text not null default 'active' check (status in ('active', 'at_risk', 'paused', 'closed')),
  is_private boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  is_private boolean not null default false,
  created_at timestamptz not null default now()
);

-- The team on a client or project; at most one Lead each.
create table public.client_team (
  client_id uuid not null references public.clients (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  is_lead boolean not null default false,
  primary key (client_id, person_id)
);
create unique index client_team_one_lead on public.client_team (client_id) where is_lead;

create table public.project_team (
  project_id uuid not null references public.projects (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  is_lead boolean not null default false,
  primary key (project_id, person_id)
);
create unique index project_team_one_lead on public.project_team (project_id) where is_lead;

-- Guests join only the rooms they are invited to (Q44, Q47). zone_id is a room id from the world.
create table public.guest_rooms (
  person_id uuid not null references public.people (id) on delete cascade,
  zone_id text not null check (char_length(zone_id) between 1 and 80),
  primary key (person_id, zone_id)
);

-- ---------------------------------------------------------------------------------------------
-- Who is asking. Security definer so policies can call them without recursing through RLS.

create function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.people where id = auth.uid()
$$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'admin' from public.people where id = auth.uid()), false)
$$;

create function public.on_client_team(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.client_team where client_id = cid and person_id = auth.uid())
$$;

create function public.leads_client(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.client_team where client_id = cid and person_id = auth.uid() and is_lead)
$$;

-- Q48: admins see everything; members see every client except private ones they are not on;
-- guests see no records.
create function public.can_see_client(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case public.my_role()
    when 'admin' then exists (select 1 from public.clients where id = cid)
    when 'member' then exists (
      select 1 from public.clients c where c.id = cid and (not c.is_private or public.on_client_team(cid)))
    else false
  end
$$;

create function public.can_see_project(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.projects p
    where p.id = pid and public.can_see_client(p.client_id) and (
      not p.is_private or public.is_admin() or public.leads_client(p.client_id)
      or exists (select 1 from public.project_team t where t.project_id = pid and t.person_id = auth.uid())))
$$;

-- Q45/Q46: important changes (dates, status, team, privacy, deletions) need the Lead or an admin.
create function public.can_change_important(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or (public.my_role() = 'member' and public.leads_client(cid))
$$;

-- Everyday changes: any member on that client's team (and its Lead, and admins).
create function public.can_change_everyday(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or (public.my_role() = 'member' and public.on_client_team(cid))
$$;

-- ---------------------------------------------------------------------------------------------
-- Row-level security: reads only. No table grants insert/update/delete to signed-in people.

alter table public.people enable row level security;
alter table public.invites enable row level security;
alter table public.clients enable row level security;
alter table public.projects enable row level security;
alter table public.client_team enable row level security;
alter table public.project_team enable row level security;
alter table public.guest_rooms enable row level security;

-- Everyone in the office sees who works there (names for chat and calls); emails only admins
-- (see people_directory below).
create policy people_read on public.people for select to authenticated
  using (public.my_role() is not null);
create policy invites_read on public.invites for select to authenticated using (public.is_admin());
create policy clients_read on public.clients for select to authenticated using (public.can_see_client(id));
create policy projects_read on public.projects for select to authenticated using (public.can_see_project(id));
create policy client_team_read on public.client_team for select to authenticated using (public.can_see_client(client_id));
create policy project_team_read on public.project_team for select to authenticated using (public.can_see_project(project_id));
create policy guest_rooms_read on public.guest_rooms for select to authenticated
  using (public.is_admin() or person_id = auth.uid());

revoke all on public.people, public.invites, public.clients, public.projects, public.client_team,
  public.project_team, public.guest_rooms from anon, authenticated;
grant select on public.invites, public.clients, public.projects, public.client_team,
  public.project_team, public.guest_rooms to authenticated;
-- people: every column but email; admins read emails through people_directory.
grant select (id, name, role, is_owner, is_demo, created_at) on public.people to authenticated;

create function public.people_directory()
returns table (id uuid, name text, email text, role text, is_owner boolean, is_demo boolean)
language sql stable security definer set search_path = public as $$
  select id, name, case when public.is_admin() or id = auth.uid() then email end, role, is_owner, is_demo
  from public.people where public.my_role() is not null order by name
$$;

-- ---------------------------------------------------------------------------------------------
-- Changes. Each raises 'forbidden' (sqlstate 42501) when the caller may not make it.

-- First sign-in: take up an invite, or become the owner of an empty office. Returns your row.
create function public.claim_membership(display_name text default null)
returns public.people
language plpgsql security definer set search_path = public as $$
declare
  me public.people;
  mail text := lower(coalesce(auth.jwt() ->> 'email', ''));
  inv public.invites;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into me from public.people where id = auth.uid();
  if found then return me; end if;
  select * into inv from public.invites where email = mail;
  if found then
    insert into public.people (id, name, email, role)
      values (auth.uid(), coalesce(nullif(trim(display_name), ''), split_part(mail, '@', 1)), mail, inv.role)
      returning * into me;
    delete from public.invites where email = mail;
    return me;
  end if;
  if not exists (select 1 from public.people where not is_demo) then
    insert into public.people (id, name, email, role, is_owner)
      values (auth.uid(), coalesce(nullif(trim(display_name), ''), split_part(mail, '@', 1)), mail, 'admin', true)
      returning * into me;
    return me;
  end if;
  raise exception 'not invited' using errcode = '42501';
end $$;

create function public.set_my_name(new_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.people set name = trim(new_name) where id = auth.uid();
end $$;

-- Admins run the office (Q44). The owner's role never changes, and nobody demotes themselves
-- out of the last admin seat.
create function public.set_role(person uuid, new_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if new_role not in ('admin', 'member', 'guest') then raise exception 'bad role' using errcode = '22023'; end if;
  if exists (select 1 from public.people where id = person and is_owner) and new_role <> 'admin' then
    raise exception 'the owner stays an admin' using errcode = '42501';
  end if;
  update public.people set role = new_role where id = person;
  -- Guests are on no team (they see no records).
  if new_role = 'guest' then
    delete from public.client_team where person_id = person;
    delete from public.project_team where person_id = person;
  end if;
end $$;

create function public.invite(email text, new_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if new_role not in ('admin', 'member', 'guest') then raise exception 'bad role' using errcode = '22023'; end if;
  insert into public.invites (email, role, invited_by) values (lower(trim(email)), new_role, auth.uid())
    on conflict (email) do update set role = excluded.role, invited_by = excluded.invited_by;
end $$;

create function public.cancel_invite(email text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.invites i where i.email = lower(trim(cancel_invite.email));
end $$;

-- Q46: the Lead and the team are important changes (Lead or admin). The new Lead must be a member.
create function public.set_client_lead(client uuid, person uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_change_important(client) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from public.people where id = person and role in ('admin', 'member')) then
    raise exception 'a lead must be a member or admin' using errcode = '22023';
  end if;
  update public.client_team set is_lead = false where client_id = client and is_lead;
  insert into public.client_team (client_id, person_id, is_lead) values (client, person, true)
    on conflict (client_id, person_id) do update set is_lead = true;
end $$;

create function public.set_client_team(client uuid, person uuid, on_team boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_change_important(client) then raise exception 'forbidden' using errcode = '42501'; end if;
  if on_team then
    if not exists (select 1 from public.people where id = person and role in ('admin', 'member')) then
      raise exception 'guests join rooms, not teams' using errcode = '22023';
    end if;
    insert into public.client_team (client_id, person_id) values (client, person) on conflict do nothing;
  else
    delete from public.client_team where client_id = client and person_id = person;
  end if;
end $$;

-- Q48: a Lead or an admin can mark a client private.
create function public.set_client_private(client uuid, private boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_change_important(client) then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.clients set is_private = private where id = client;
end $$;

create function public.set_client_status(client uuid, new_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_change_important(client) then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.clients set status = new_status where id = client;
end $$;

-- Admins create clients (they run the office); the creator's team assignment follows separately.
create function public.create_client(client_name text, private boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into public.clients (name, is_private) values (trim(client_name), private) returning id into cid;
  return cid;
end $$;

create function public.set_guest_room(person uuid, zone text, allowed boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from public.people where id = person and role = 'guest') then
    raise exception 'only guests have room invites' using errcode = '22023';
  end if;
  if allowed then
    insert into public.guest_rooms (person_id, zone_id) values (person, zone) on conflict do nothing;
  else
    delete from public.guest_rooms where person_id = person and zone_id = zone;
  end if;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
