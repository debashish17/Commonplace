-- M12: the office as a connector in Claude and ChatGPT (QUESTIONNAIRE Q60-Q64).
--
-- Supabase's OAuth server signs people in for them, and the token it gives is an ordinary sign-in
-- with one more claim, client_id. Whoever holds such a token could also call the database
-- directly, not only through the server's /mcp, so the rules are here, where both meet:
--   - an office takes connectors only once an admin turns them on, never a demo office, never a guest;
--   - through a connector nobody is an admin, and nobody holds the right to important changes:
--     it proposes, and approves only everyday changes, within what the person may do anyway;
--   - what a connector proposed or decided says so ("via Claude").

-- The admin's switch: off until they turn it on.
alter table public.office_settings add column connectors boolean not null default false;

create function public.via_connector() returns boolean
language sql stable set search_path = public as $$
  select coalesce(auth.jwt() ? 'client_id', false)
$$;

-- Which connector, by the name it registered with.
create function public.connector_name() returns text
language sql stable security definer set search_path = public, auth as $$
  select case when public.via_connector() then left(coalesce(
    (select c.client_name from auth.oauth_clients c where c.id::text = auth.jwt() ->> 'client_id'), 'a connector'), 80) end
$$;

-- Everything asks these two who and where somebody is: a connector that may not come in is nobody, nowhere.
create or replace function public.my_office() returns uuid
language sql stable security definer set search_path = public as $$
  select p.office_id from public.people p join public.offices o on o.id = p.office_id
  where p.id = auth.uid() and (o.ends_at is null or o.ends_at > now())
    and (not public.via_connector() or (o.kind = 'team' and p.role <> 'guest'
      and exists (select 1 from public.office_settings s where s.office_id = o.id and s.connectors)))
$$;
create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select case when public.via_connector() and p.role = 'admin' then 'member' else p.role end
  from public.people p join public.offices o on o.id = p.office_id
  where p.id = auth.uid() and (o.ends_at is null or o.ends_at > now())
    and (not public.via_connector() or (o.kind = 'team' and p.role <> 'guest'
      and exists (select 1 from public.office_settings s where s.office_id = o.id and s.connectors)))
$$;
create or replace function public.can_change_important(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select not public.via_connector() and public.can_see_client(cid) and (public.is_admin() or public.leads_client(cid))
$$;

-- "via Claude" on a change: who proposed it, and who decided it, through which connector.
alter table public.changes
  add column via text check (char_length(via) <= 80),
  add column decided_via text check (char_length(decided_via) <= 80);
create function public.mark_via() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.via := public.connector_name();
    new.decided_via := null;
  else
    new.via := old.via;
    new.decided_via := case when new.status is distinct from old.status then public.connector_name() else old.decided_via end;
  end if;
  return new;
end $$;
create trigger changes_via before insert or update on public.changes for each row execute function public.mark_via();

-- And on a chat message the server posted for one.
alter table public.chat_messages add column via text check (char_length(via) <= 80);

create function public.set_connectors(turn_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if public.in_demo() then raise exception 'a demo office takes no connectors' using errcode = '22023'; end if;
  update public.office_settings set connectors = turn_on, updated_by = auth.uid(), updated_at = now() where office_id = public.my_office();
end $$;

-- What connectors did, for the admin and for the person: which tool, when, whether it worked. Not
-- what was asked or answered: that is records, and stays where it is.
create table public.connector_calls (
  id bigint generated always as identity primary key,
  office_id uuid not null references public.offices (id) on delete cascade,
  person_id uuid references public.people (id) on delete set null,
  connector text not null check (char_length(connector) between 1 and 80),
  tool text not null check (char_length(tool) between 1 and 60),
  ok boolean not null,
  at timestamptz not null default now()
);
create index connector_calls_office_at on public.connector_calls (office_id, at desc);
alter table public.connector_calls enable row level security;
create policy connector_calls_read on public.connector_calls for select to authenticated
  using (office_id = (select public.my_office()) and (public.is_admin() or person_id = auth.uid()));
revoke insert, update, delete on public.connector_calls from anon, authenticated;

revoke execute on function public.via_connector(), public.connector_name(), public.set_connectors(boolean) from public, anon;
grant execute on function public.via_connector(), public.connector_name(), public.set_connectors(boolean) to authenticated;
revoke execute on function public.mark_via() from public, anon, authenticated;
