-- What visitors send the developer from the site (2026-12-28): a request for access for their team,
-- feedback on the demo, or a message. Only the server writes them (POST /notes, limited per address);
-- nobody signed in reads them through the API. The developer reads them in the database
-- (the Supabase table editor, or `select * from public.visitor_notes order by created_at desc`).

create table public.visitor_notes (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('access', 'feedback', 'contact')),
  name text not null default '' check (length(name) <= 80),
  email text not null default '' check (length(email) <= 200),
  team text not null default '' check (length(team) <= 120),
  message text not null default '' check (length(message) <= 2000),
  page text not null default '' check (length(page) <= 200),
  created_at timestamptz not null default now()
);

alter table public.visitor_notes enable row level security;
revoke all on public.visitor_notes from anon, authenticated;
