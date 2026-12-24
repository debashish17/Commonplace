-- Joining, one person at a time (docs/rethink/REVIEW.md, S17). An opened sign-in link is reported
-- twice by the browser, so two claims for the same person arrive together: both found nobody and
-- the second insert failed, which told a new owner "Not in this office yet". Two first visitors
-- arriving together would both have owned the office. Same rules as before, now taken in turn.

create or replace function public.claim_membership(display_name text default null)
returns public.people
language plpgsql security definer set search_path = public as $$
declare
  me public.people;
  mail text := lower(coalesce(auth.jwt() ->> 'email', ''));
  inv public.invites;
  owned boolean;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  select * into me from public.people where id = auth.uid();
  if found then return me; end if;
  -- How this session signed in: anything but a password proves the person reads that inbox.
  if not exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end) m
    where m ->> 'method' in ('otp', 'magiclink', 'email/signup', 'invite', 'recovery', 'email_change', 'oauth')) then
    raise exception 'use the email link to join' using errcode = '42501';
  end if;
  -- Held until this claim is saved; whoever waited looks again.
  perform pg_advisory_xact_lock(hashtext('public.claim_membership'));
  select * into me from public.people where id = auth.uid();
  if found then return me; end if;
  select exists (select 1 from public.people where is_owner) into owned;
  select * into inv from public.invites where email = mail;
  if found then
    insert into public.people (id, name, email, role, is_owner)
      values (auth.uid(), left(coalesce(nullif(trim(display_name), ''), split_part(mail, '@', 1)), 40), mail, inv.role, inv.is_owner and not owned)
      returning * into me;
    delete from public.invites where email = mail;
    return me;
  end if;
  -- An empty office with no named owner belongs to whoever signs in first (a team setting it up).
  if not exists (select 1 from public.people where not is_demo) and not exists (select 1 from public.invites i where i.is_owner) then
    insert into public.people (id, name, email, role, is_owner)
      values (auth.uid(), left(coalesce(nullif(trim(display_name), ''), split_part(mail, '@', 1)), 40), mail, 'admin', true)
      returning * into me;
    return me;
  end if;
  raise exception 'not invited' using errcode = '42501';
end $$;
