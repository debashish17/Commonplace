-- How the site is used, for the developer who runs it (the operator's page, 2026-12-28). Counted,
-- not tracked: a visit or a click adds one to that day's count for its page and label. Nothing
-- about who: no person, no address, no cookie. Only the server writes or reads it.

create table public.site_counts (
  day date not null default (now() at time zone 'utc')::date,
  kind text not null check (kind in ('visit', 'click', 'demo', 'signin', 'request', 'office')),
  path text not null default '' check (length(path) <= 120),
  label text not null default '' check (length(label) <= 60),
  count integer not null default 0,
  primary key (day, kind, path, label)
);

alter table public.site_counts enable row level security;
revoke all on public.site_counts from anon, authenticated;
