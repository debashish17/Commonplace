-- M5 · Business meetings (PRODUCT.md pillar 1 "Personal or business", Q7a, Q16).
--
-- A business call or meeting is transcribed (each person captions their own speech). When it
-- ends, the server splits it into topics, one per client it touched, writes each topic on that
-- client's timeline, and proposes record changes from it. Topics it cannot place go to the
-- drawer (Approvals · Unassigned topics) until someone gives them a client.
--
-- The server writes these tables with its own database connection; people only read them, and
-- place unassigned topics through assign_topic().

create table public.meetings (
  id uuid primary key default gen_random_uuid(),
  call_id text not null,
  zone_id text,
  started_at timestamptz not null,
  ended_at timestamptz not null default now(),
  attendees uuid[] not null default '{}',
  summary text not null check (char_length(summary) <= 2000),
  extractor text not null default 'fixture'
);

-- Full transcripts are stricter than summaries (Q49 table): attendees, the Lead of a client the
-- meeting touched, and admins.
create table public.meeting_transcripts (
  meeting_id uuid primary key references public.meetings (id) on delete cascade,
  lines jsonb not null default '[]'::jsonb
);

create table public.meeting_topics (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.meetings (id) on delete cascade,
  client_id uuid references public.clients (id) on delete set null,
  project_id uuid references public.projects (id) on delete set null,
  title text not null check (char_length(title) between 1 and 160),
  summary text not null check (char_length(summary) <= 2000),
  -- Transcript line numbers this topic came from.
  lines int[] not null default '{}',
  -- Proposals waiting for a client (unassigned topics); applied as changes when assigned.
  proposals jsonb not null default '[]'::jsonb,
  assigned_by uuid references public.people (id) on delete set null,
  created_at timestamptz not null default now()
);
create index meeting_topics_client on public.meeting_topics (client_id);
create index meeting_topics_unassigned on public.meeting_topics (meeting_id) where client_id is null;

alter table public.changes add column meeting_id uuid references public.meetings (id) on delete set null;
alter table public.timeline add column meeting_id uuid references public.meetings (id) on delete set null;

-- ---------------------------------------------------------------------------------------------

create function public.attended(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.meetings m where m.id = mid and auth.uid() = any (m.attendees))
$$;

-- Summaries: admins, attendees (guests too, to confirm what was said), and anyone who may see a
-- client the meeting touched.
create function public.can_see_meeting(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or public.attended(mid) or exists (
    select 1 from public.meeting_topics t where t.meeting_id = mid and t.client_id is not null and public.can_see_client(t.client_id))
$$;

-- Transcripts: admins, attendees, and the Lead of a client the meeting touched.
create function public.can_read_transcript(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or public.attended(mid) or exists (
    select 1 from public.meeting_topics t where t.meeting_id = mid and t.client_id is not null and public.leads_client(t.client_id))
$$;

alter table public.meetings enable row level security;
alter table public.meeting_transcripts enable row level security;
alter table public.meeting_topics enable row level security;

create policy meetings_read on public.meetings for select to authenticated using (public.can_see_meeting(id));
create policy meeting_transcripts_read on public.meeting_transcripts for select to authenticated using (public.can_read_transcript(meeting_id));
-- A topic: its client's readers; unplaced topics, the meeting's attendees and admins (and
-- members, who may place them; guests never see records).
create policy meeting_topics_read on public.meeting_topics for select to authenticated using (
  case when client_id is not null then public.can_see_client(client_id) or public.attended(meeting_id) or public.is_admin()
       else public.is_admin() or public.attended(meeting_id) or public.my_role() = 'member' end);

revoke all on public.meetings, public.meeting_transcripts, public.meeting_topics from anon, authenticated;
grant select on public.meetings, public.meeting_transcripts, public.meeting_topics to authenticated;

-- Place an unassigned topic on a client (a member who may see it, or an admin): it lands on the
-- client's timeline, and its proposals become changes waiting for approval.
create function public.assign_topic(topic uuid, client uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.meeting_topics;
  p jsonb;
  f jsonb;
  cid uuid;
begin
  if public.my_role() not in ('admin', 'member') or not public.can_see_client(client) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into t from public.meeting_topics where id = topic for update;
  if not found or t.client_id is not null then raise exception 'already placed' using errcode = '22023'; end if;
  update public.meeting_topics set client_id = client, assigned_by = auth.uid() where id = topic;
  insert into public.timeline (client_id, kind, text, actor_id, meeting_id)
    values (client, 'meeting', 'Meeting: ' || t.title, auth.uid(), t.meeting_id);
  for p in select * from jsonb_array_elements(t.proposals) loop
    -- New promises belong to the client; new tasks go to its first project unless one is named.
    f := coalesce(p -> 'fields', '{}'::jsonb);
    if p ->> 'action' = 'create' and p ->> 'target' = 'promise' then
      f := f || jsonb_build_object('client_id', client);
    elsif p ->> 'action' = 'create' and p ->> 'target' = 'task' and not f ? 'project_id' then
      f := f || jsonb_build_object('project_id', (select id from public.projects where client_id = client order by name limit 1));
    end if;
    -- Only proposals about this client's records (or new ones for it) survive the move.
    select tc.client_id into cid from public.target_client(p ->> 'target', nullif(p ->> 'targetId', '')::uuid, f) tc;
    if cid is distinct from client then continue; end if;
    insert into public.changes (client_id, target, action, target_id, fields, before, kind, summary, source, meeting_id)
      values (client, p ->> 'target', p ->> 'action', nullif(p ->> 'targetId', '')::uuid, f,
              case when p ->> 'action' = 'create' then null else public.row_of(p ->> 'target', nullif(p ->> 'targetId', '')::uuid) end,
              public.change_kind(p ->> 'target', p ->> 'action', f), p ->> 'summary', 'meeting', t.meeting_id);
  end loop;
  update public.meeting_topics set proposals = '[]'::jsonb where id = topic;
end $$;

revoke execute on function public.assign_topic(uuid, uuid), public.attended(uuid), public.can_see_meeting(uuid),
  public.can_read_transcript(uuid) from public, anon;
grant execute on function public.assign_topic(uuid, uuid), public.attended(uuid), public.can_see_meeting(uuid),
  public.can_read_transcript(uuid) to authenticated;
