-- Correcting mistakes (docs/rethink/PRODUCT_REVIEW.md, P7): a client could be neither renamed nor
-- removed, though its page said so. Finished work is "Closed"; removing is for mistakes and for a
-- client who asks for their data to go, and takes everything filed under it along.

create function public.rename_client(client uuid, new_name text) returns void
language plpgsql security definer set search_path = public as $$
declare old text;
begin
  if not public.can_change_important(client) then raise exception 'forbidden' using errcode = '42501'; end if;
  select name into old from public.clients where id = client for update;
  if trim(new_name) = old then return; end if;
  update public.clients set name = trim(new_name) where id = client;
  insert into public.timeline (client_id, kind, text, actor_id) values (client, 'change', 'Renamed from ' || old || ' to ' || trim(new_name), auth.uid());
end $$;

create function public.delete_client(client uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.clients where id = client;
end $$;

revoke execute on function public.rename_client(uuid, text), public.delete_client(uuid) from public, anon;
grant execute on function public.rename_client(uuid, text), public.delete_client(uuid) to authenticated;

-- A proposed change could name a client to delete, which then failed on its own timeline entry.
alter table public.changes add constraint changes_never_delete_a_client check (not (target = 'client' and action = 'delete'));
