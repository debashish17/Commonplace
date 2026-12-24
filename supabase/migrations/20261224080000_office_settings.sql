-- M10: the office's layout preset and theme, chosen by an admin for everyone. One row.
-- The office server reads and writes it; signed-in people may read it.
create table public.office_settings (
  id boolean primary key default true check (id),
  layout text not null default 'clusters',
  theme text not null default 'daylight',
  updated_by uuid references public.people(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.office_settings (id) values (true);
alter table public.office_settings enable row level security;
create policy office_settings_read on public.office_settings for select to authenticated using (true);
revoke insert, update, delete on public.office_settings from anon, authenticated;
