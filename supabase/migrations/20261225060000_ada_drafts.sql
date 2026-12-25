-- What Ada drafts for somebody is kept for them (docs/rethink/PRODUCT_REVIEW.md, P9): it lived in
-- the open page only, so a reload lost it, though "Drafts from Ada" on My day was approved (Q53).

create table public.ada_drafts (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people (id) on delete cascade,
  title text not null check (length(title) between 1 and 160),
  body text not null check (length(body) between 1 and 4000),
  -- The clients whose records it was written from.
  client_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
create index ada_drafts_person on public.ada_drafts (person_id, created_at desc);
alter table public.ada_drafts enable row level security;
revoke all on public.ada_drafts from public, anon, authenticated;
grant select, delete on public.ada_drafts to authenticated;

-- Yours alone, and only while you may see every client in it. The server writes them.
create policy ada_drafts_read on public.ada_drafts for select to authenticated
  using (person_id = auth.uid() and not exists (select 1 from unnest(client_ids) c where not public.can_see_client(c)));
create policy ada_drafts_remove on public.ada_drafts for delete to authenticated using (person_id = auth.uid());

-- Removing a client removes everything written about them (delete_client).
create function public.forget_drafts() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.ada_drafts where old.id = any (client_ids);
  return null;
end $$;
revoke execute on function public.forget_drafts() from public, anon, authenticated;
create trigger clients_forget_drafts after delete on public.clients for each row execute function public.forget_drafts();
