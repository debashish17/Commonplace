-- M7: the company brain. Linked pages for clients, projects, people, decisions and meeting topics.
-- The AI (the server's brain writer) writes lines from the records, meetings and noted room chat;
-- people edit and add lines. A line a person edited is theirs: the writer never changes it again.
-- Every line carries its source. Visibility is per line, so a person's page never shows a line
-- about a private client to someone who may not see that client.

create table public.brain_pages (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,                    -- the writer's stable key, e.g. client:<id>
  kind text not null check (kind in ('client', 'project', 'person', 'decision', 'topic')),
  title text not null check (char_length(title) between 1 and 120),
  client_id uuid references public.clients (id) on delete cascade,
  project_id uuid references public.projects (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index brain_pages_title on public.brain_pages (lower(title));

create table public.brain_lines (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references public.brain_pages (id) on delete cascade,
  position int not null default 0,
  text text not null check (char_length(text) between 1 and 600),
  source_kind text not null check (source_kind in ('record', 'timeline', 'meeting', 'change', 'chat', 'person')),
  source_id uuid,
  client_id uuid references public.clients (id) on delete cascade,
  ai_key text,                                 -- the writer's key for its own line; null for added lines
  author text not null default 'ai' check (author in ('ai', 'person')),
  edited_by uuid references public.people (id) on delete set null,
  edited_at timestamptz,
  created_at timestamptz not null default now(),
  unique (page_id, ai_key)
);
create index brain_lines_page on public.brain_lines (page_id, position);

create table public.brain_links (
  from_page uuid not null references public.brain_pages (id) on delete cascade,
  to_page uuid not null references public.brain_pages (id) on delete cascade,
  primary key (from_page, to_page)
);

-- Room chat the brain keeps: lines that record a decision or an agreement in a client's room.
create table public.room_notes (
  id uuid primary key default gen_random_uuid(),
  zone_id text not null,
  client_id uuid not null references public.clients (id) on delete cascade,
  author_id uuid references public.people (id) on delete set null,
  text text not null check (char_length(text) between 1 and 500),
  at timestamptz not null default now()
);

create function public.can_see_brain(cid uuid, pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when pid is not null then public.can_see_project(pid)
    when cid is not null then public.can_see_client(cid)
    else public.my_role() in ('admin', 'member')
  end
$$;

alter table public.brain_pages enable row level security;
alter table public.brain_lines enable row level security;
alter table public.brain_links enable row level security;
alter table public.room_notes enable row level security;
create policy brain_pages_read on public.brain_pages for select to authenticated using (public.can_see_brain(client_id, project_id));
create policy brain_lines_read on public.brain_lines for select to authenticated using (
  public.can_see_brain(client_id, null) and exists (select 1 from public.brain_pages p where p.id = page_id and public.can_see_brain(p.client_id, p.project_id)));
create policy brain_links_read on public.brain_links for select to authenticated using (
  exists (select 1 from public.brain_pages p where p.id = from_page and public.can_see_brain(p.client_id, p.project_id))
  and exists (select 1 from public.brain_pages p where p.id = to_page and public.can_see_brain(p.client_id, p.project_id)));
create policy room_notes_read on public.room_notes for select to authenticated using (public.can_see_client(client_id));
revoke insert, update, delete on public.brain_pages, public.brain_lines, public.brain_links, public.room_notes from anon, authenticated;

-- [[Title]] links of one page, from its lines (internal: the writer and the edit functions call it).
create function public.refresh_links(page uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.brain_links where from_page = page;
  insert into public.brain_links (from_page, to_page)
  select distinct page, p.id
  from public.brain_lines l
  cross join lateral regexp_matches(l.text, '\[\[([^\[\]]{1,120})\]\]', 'g') as m(g)
  join public.brain_pages p on lower(p.title) = lower(trim(m.g[1]))
  where l.page_id = page and p.id <> page;
$$;
revoke all on function public.refresh_links(uuid) from public, anon, authenticated;

create function public.edit_brain_line(line uuid, body text) returns void
language plpgsql security definer set search_path = public as $$
declare
  l public.brain_lines;
begin
  if public.my_role() not in ('admin', 'member') then raise exception 'forbidden: guests do not edit the brain'; end if;
  select * into l from public.brain_lines where id = line;
  if l.id is null or not public.can_see_brain(l.client_id, null)
     or not exists (select 1 from public.brain_pages p where p.id = l.page_id and public.can_see_brain(p.client_id, p.project_id)) then
    raise exception 'forbidden: no such line';
  end if;
  if char_length(trim(body)) = 0 then
    delete from public.brain_lines where id = line;
  else
    update public.brain_lines set text = trim(body), author = 'person', edited_by = auth.uid(), edited_at = now() where id = line;
  end if;
  update public.brain_pages set updated_at = now() where id = l.page_id;
  perform public.refresh_links(l.page_id);
end;
$$;

create function public.add_brain_line(page uuid, body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  p public.brain_pages;
  out_id uuid;
begin
  if public.my_role() not in ('admin', 'member') then raise exception 'forbidden: guests do not edit the brain'; end if;
  select * into p from public.brain_pages where id = page;
  if p.id is null or not public.can_see_brain(p.client_id, p.project_id) then raise exception 'forbidden: no such page'; end if;
  if char_length(trim(body)) = 0 then raise exception 'empty line'; end if;
  insert into public.brain_lines (page_id, position, text, source_kind, client_id, author, edited_by, edited_at)
    values (page, coalesce((select max(position) + 1 from public.brain_lines where page_id = page), 0), trim(body), 'person', p.client_id, 'person', auth.uid(), now())
    returning id into out_id;
  update public.brain_pages set updated_at = now() where id = page;
  perform public.refresh_links(page);
  return out_id;
end;
$$;

-- The brain is one more search source (M6 index): lines people wrote and noted room chat.
alter table public.search_docs drop constraint search_docs_kind_check;
alter table public.search_docs add constraint search_docs_kind_check check (kind in ('client', 'project', 'milestone', 'task', 'promise', 'timeline', 'topic', 'brain'));
drop policy search_docs_read on public.search_docs;
create policy search_docs_read on public.search_docs for select to authenticated using (
  case
    when project_id is not null then public.can_see_project(project_id)
    when client_id is not null then public.can_see_client(client_id)
    when meeting_id is not null then public.can_see_meeting(meeting_id)
    when kind = 'brain' then public.my_role() in ('admin', 'member')
    else false
  end
);
