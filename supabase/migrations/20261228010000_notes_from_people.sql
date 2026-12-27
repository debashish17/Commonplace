-- A note sent signed in (2026-12-28): somebody with no office yet asks for one after signing in,
-- with Google or by email link. Its address is the one they signed in with, and they can see what
-- became of their request. The developer marks it done, or makes the office (pnpm office:new or
-- the operator's page), which ties the office to it.

alter table public.visitor_notes
  add column person_id uuid references auth.users (id) on delete set null,
  add column status text not null default 'new' check (status in ('new', 'done')),
  add column office_id uuid references public.offices (id) on delete set null;

create index visitor_notes_person on public.visitor_notes (person_id, created_at desc);
create index visitor_notes_email on public.visitor_notes (lower(email), created_at desc);
