-- The AI gaps (docs/rethink/REVIEW.md "AI"): what was proposed and what used to be true are
-- searchable, documents are indexed whole, usage is counted, and a page can carry a short written summary with its sources.

-- One record may need several lines in the index (a long document, a record's past).
alter table public.search_docs add column part int not null default 0;
alter table public.search_docs drop constraint search_docs_kind_ref_id_key;
alter table public.search_docs add constraint search_docs_ref unique (kind, ref_id, part);
alter table public.search_docs drop constraint search_docs_kind_check;
alter table public.search_docs add constraint search_docs_kind_check
  check (kind in ('client', 'project', 'milestone', 'task', 'promise', 'timeline', 'topic', 'brain', 'change', 'document'));
drop policy search_docs_read on public.search_docs;
create policy search_docs_read on public.search_docs for select to authenticated using (
  case
    when project_id is not null then public.can_see_project(project_id)
    when client_id is not null then public.can_see_client(client_id)
    when meeting_id is not null then public.can_see_meeting(meeting_id)
    when kind in ('brain', 'document') then public.my_role() in ('admin', 'member')
    else false
  end
);

-- What the AI cost: one row per request, no text of it. Admins read it.
create table public.ai_usage (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  person_id uuid references public.people (id) on delete set null,
  feature text not null check (feature in ('ask', 'agent', 'meeting', 'summary')),
  model text not null,
  outcome text not null check (outcome in ('model', 'fallback', 'over_budget')),
  calls int not null default 0,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  ms int not null default 0
);
create index ai_usage_at on public.ai_usage (at desc);
alter table public.ai_usage enable row level security;
create policy ai_usage_read on public.ai_usage for select to authenticated using (public.is_admin());
revoke all on public.ai_usage from anon, authenticated;
grant select on public.ai_usage to authenticated;

-- "Where things stand": a few sentences on a client or project page, each citing lines of that page.
create table public.brain_summaries (
  page_id uuid primary key references public.brain_pages (id) on delete cascade,
  claims jsonb not null,
  model text not null,
  -- What it was written from; when the page's lines change, it is out of date.
  inputs text not null,
  at timestamptz not null default now()
);
alter table public.brain_summaries enable row level security;
create policy brain_summaries_read on public.brain_summaries for select to authenticated using (
  exists (select 1 from public.brain_pages p where p.id = page_id and public.can_see_brain(p.client_id, p.project_id)));
revoke all on public.brain_summaries from anon, authenticated;
grant select on public.brain_summaries to authenticated;
