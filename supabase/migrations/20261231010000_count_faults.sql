-- Faults are counted like visits (2026-12-31): a page that broke, or an answer the server could not
-- give, adds one to that day's count for its page and its kind. Nothing about who, as before.
alter table public.site_counts drop constraint site_counts_kind_check;
alter table public.site_counts add constraint site_counts_kind_check
  check (kind in ('visit', 'click', 'demo', 'signin', 'request', 'office', 'error'));
