-- After the review (docs/rethink/REVIEW.md): what people say survives a restart, and nothing is
-- rebuilt when nothing changed. The office server alone reads and writes these tables; it decides
-- who may read a channel, so signed-in people get no access here at all.

-- R4: chat lived in the server's memory and was gone when the last person left.
create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (char_length(channel) between 1 and 160),
  from_id text not null check (char_length(from_id) between 1 and 80),
  from_name text not null check (char_length(from_name) between 1 and 40),
  text text not null check (char_length(text) between 1 and 2000),
  at timestamptz not null default now()
);
create index chat_messages_channel_at on public.chat_messages (channel, at desc);

-- Up to when each person has read each channel, so messages sent while they were away show as unread.
create table public.chat_reads (
  person_id uuid not null references public.people (id) on delete cascade,
  channel text not null check (char_length(channel) between 1 and 160),
  read_at timestamptz not null default now(),
  primary key (person_id, channel)
);

-- R3: a meeting's lines are kept as they are said, and until its notes are saved.
create table public.meeting_drafts (
  id uuid primary key,
  call_id text not null,
  zone_id text,
  started_at timestamptz not null,
  attendees text[] not null default '{}'
);
create table public.meeting_draft_lines (
  draft_id uuid not null references public.meeting_drafts (id) on delete cascade,
  n int not null,
  speaker_id text not null,
  speaker text not null,
  text text not null,
  at timestamptz not null,
  primary key (draft_id, n)
);

-- R2: every question rewrote the whole brain and rebuilt the index. These counters move whenever
-- something they are built from changes, in the same transaction, so an unchanged office costs one read.
create table public.data_versions (
  name text primary key,
  v bigint not null default 0
);
insert into public.data_versions (name) values ('records'), ('brain');
-- What the brain and the search index were last built from: the counters above, and the settings.
create table public.sync_marks (
  name text primary key,
  mark text not null
);

create function public.bump_version() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.data_versions set v = v + 1 where name = tg_argv[0];
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['clients', 'projects', 'client_team', 'project_team', 'milestones', 'tasks', 'promises',
    'timeline', 'changes', 'meetings', 'meeting_topics', 'room_notes', 'documents'] loop
    execute format('create trigger %I after insert or update or delete on public.%I for each statement execute function public.bump_version(''records'')', t || '_version', t);
  end loop;
  foreach t in array array['brain_pages', 'brain_lines'] loop
    execute format('create trigger %I after insert or update or delete on public.%I for each statement execute function public.bump_version(''brain'')', t || '_version', t);
  end loop;
end $$;
-- People: names and roles, not looks.
create trigger people_version after insert or delete or update of name, role, is_owner on public.people
  for each statement execute function public.bump_version('records');

alter table public.chat_messages enable row level security;
alter table public.chat_reads enable row level security;
alter table public.meeting_drafts enable row level security;
alter table public.meeting_draft_lines enable row level security;
alter table public.data_versions enable row level security;
alter table public.sync_marks enable row level security;
revoke all on public.chat_messages, public.chat_reads, public.meeting_drafts, public.meeting_draft_lines, public.data_versions, public.sync_marks
  from anon, authenticated;
revoke execute on function public.bump_version() from public, anon, authenticated;
