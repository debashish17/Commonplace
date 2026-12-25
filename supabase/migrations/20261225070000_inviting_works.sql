-- Inviting somebody never worked (docs/rethink/REVIEW.md, R25): "on conflict (email)" could mean
-- the column or this function's own argument, so the database refused every invite. Nothing tested
-- an admin inviting anyone; access/functions.test.ts now calls every function for somebody who may.
create or replace function public.invite(email text, new_role text) returns void
language plpgsql security definer set search_path = public as $$
declare
  mail text := lower(trim(invite.email));
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if new_role not in ('admin', 'member', 'guest') then raise exception 'bad role' using errcode = '22023'; end if;
  if mail is null or mail !~ '^[^\s@]+@[^\s@]+$' then raise exception 'that is not an email address' using errcode = '22023'; end if;
  if exists (select 1 from public.people p where lower(p.email) = mail) then
    raise exception 'they are already in this office' using errcode = '22023';
  end if;
  -- Asked again, the role follows; the invite that names the owner stays an admin's.
  insert into public.invites (email, role, invited_by) values (mail, new_role, auth.uid())
    on conflict on constraint invites_pkey
    do update set role = case when invites.is_owner then invites.role else excluded.role end, invited_by = excluded.invited_by;
end $$;
