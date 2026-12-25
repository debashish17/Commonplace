-- M6: one search index over the records, for "ask the office".
-- The server writes it (it builds one short text per record); people only read it, through
-- row-level security that follows the record behind each line. Keyword search uses Postgres
-- full text; meaning search uses pgvector. Embeddings come from a switchable provider, so the
-- vector has no fixed size: each row says which model made it, and only one model is compared.

create extension if not exists vector with schema extensions;

create table public.search_docs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('client', 'project', 'milestone', 'task', 'promise', 'timeline', 'topic')),
  ref_id uuid not null,
  client_id uuid references public.clients (id) on delete cascade,
  project_id uuid references public.projects (id) on delete cascade,
  meeting_id uuid references public.meetings (id) on delete cascade,
  title text not null,
  body text not null,
  hash text not null,
  tsv tsvector generated always as (to_tsvector('english', title || ' ' || body)) stored,
  embedding extensions.vector,
  embed_model text,
  updated_at timestamptz not null default now(),
  unique (kind, ref_id)
);
create index search_docs_tsv on public.search_docs using gin (tsv);
create index search_docs_client on public.search_docs (client_id);

alter table public.search_docs enable row level security;
create policy search_docs_read on public.search_docs for select to authenticated using (
  case
    when project_id is not null then public.can_see_project(project_id)
    when client_id is not null then public.can_see_client(client_id)
    when meeting_id is not null then public.can_see_meeting(meeting_id)
    else false
  end
);
revoke insert, update, delete on public.search_docs from anon, authenticated;
