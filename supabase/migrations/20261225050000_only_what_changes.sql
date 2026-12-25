-- A change holds only what it changes (docs/rethink/REVIEW.md, R23). The AI at times repeats a
-- record's other values. An echoed due date turned an everyday change into one that waits for the
-- Lead, and approving it later would have put back a date that had moved in the meantime.

create function public.what_changes(target text, target_id uuid, fields jsonb) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(f.key, f.value), '{}'::jsonb)
  from jsonb_each(fields) f, (select public.row_of(target, target_id) as was) r
  where f.value is distinct from r.was -> f.key
$$;
revoke execute on function public.what_changes(text, uuid, jsonb) from public, anon, authenticated;

create or replace function public.file_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare tc record;
begin
  select * into tc from public.target_client(new.target, case when new.action = 'create' then null else new.target_id end, new.fields);
  if tc.client_id is distinct from new.client_id then
    raise exception 'a change belongs to its record''s client' using errcode = '22023';
  end if;
  if not public.fields_ok(new.target, new.fields) then raise exception 'a value does not fit that record' using errcode = '22023'; end if;
  new.project_id := tc.project_id;
  if new.action = 'update' and new.status = 'pending' then
    new.fields := public.what_changes(new.target, new.target_id, new.fields);
    if new.fields = '{}'::jsonb then
      -- What a meeting said and the record already says needs nobody's decision.
      if new.source = 'meeting' then return null; end if;
      raise exception 'nothing would change: the record already says that' using errcode = '22023';
    end if;
    new.kind := public.change_kind(new.target, new.action, new.fields);
  end if;
  return new;
end $$;

-- As before, but who may approve follows the kind the change has once it is filed.
create or replace function public.propose_change(target text, action text, target_id uuid, fields jsonb, summary text)
returns public.changes
language plpgsql security definer set search_path = public as $$
declare
  ch public.changes;
  cid uuid;
begin
  fields := coalesce(fields, '{}'::jsonb);
  cid := public.check_change(target, action, target_id, fields);
  insert into public.changes (client_id, target, action, target_id, fields, before, kind, summary, proposed_by)
    values (cid, target, action, target_id, fields,
            case when action = 'create' then null else public.row_of(target, target_id) end,
            public.change_kind(target, action, fields), trim(summary), auth.uid())
    returning * into ch;
  if public.can_approve(cid, ch.kind) then
    if public.apply_change(ch, auth.uid()) then
      update public.changes set status = 'approved', decided_by = auth.uid(), decided_at = now() where id = ch.id returning * into ch;
    else
      update public.changes set status = 'stale', decided_at = now() where id = ch.id returning * into ch;
    end if;
  end if;
  return ch;
end $$;
