-- M8: the AI coworker. Its record changes always wait for approval; uploaded documents feed the brain.

-- The AI proposes on behalf of the person who asked it. Same checks as propose_change, but the
-- change is never applied at once, even when that person could approve it: a person decides.
create function public.propose_ai_change(target text, action text, target_id uuid, fields jsonb, summary text)
returns public.changes
language plpgsql security definer set search_path = public as $$
declare
  ch public.changes;
  cid uuid;
  k text;
begin
  if public.my_role() is null or public.my_role() = 'guest' then raise exception 'forbidden' using errcode = '42501'; end if;
  if target not in ('milestone', 'task', 'promise') or action not in ('create', 'update') then
    raise exception 'the AI may only add or update milestones, tasks and promises' using errcode = '22023';
  end if;
  if action <> 'create' and target_id is null then raise exception 'which record?' using errcode = '22023'; end if;
  fields := coalesce(fields, '{}'::jsonb);
  for k in select jsonb_object_keys(fields) loop
    if not k = any (public.allowed_fields(target)) then raise exception 'cannot set %', k using errcode = '22023'; end if;
  end loop;
  select tc.client_id into cid from public.target_client(target, target_id, fields) tc;
  if cid is null or not public.can_see_client(cid) then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into public.changes (client_id, target, action, target_id, fields, before, kind, summary, source, proposed_by)
    values (cid, target, action, target_id, fields,
            case when action = 'create' then null else public.row_of(target, target_id) end,
            public.change_kind(target, action, fields), trim(summary), 'ai', auth.uid())
    returning * into ch;
  return ch;
end $$;

-- Uploaded documents (text extracted by the server). Visible like the client they belong to;
-- documents for no client are visible to members and admins.
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references public.clients (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  path text not null unique,
  uploaded_by uuid references public.people (id) on delete set null,
  chars int not null default 0,
  text text not null default '',
  created_at timestamptz not null default now()
);
alter table public.documents enable row level security;
create policy documents_read on public.documents for select to authenticated using (public.can_see_brain(client_id, null));
revoke insert, update, delete on public.documents from anon, authenticated;

-- The bucket: private. Members and admins upload into their own folder (<their id>/...) and read
-- back their own files; the server reads a file with the uploader's own sign-in to extract it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 10485760, array[
  'application/pdf', 'text/plain', 'text/markdown',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do nothing;

create policy documents_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'documents' and public.my_role() in ('admin', 'member') and (storage.foldername(name))[1] = auth.uid()::text);
create policy documents_read_own on storage.objects for select to authenticated using (
  bucket_id = 'documents' and (owner = auth.uid() or public.is_admin()));

-- The brain gains document pages; their lines are sourced to the document.
alter table public.brain_pages drop constraint brain_pages_kind_check;
alter table public.brain_pages add constraint brain_pages_kind_check check (kind in ('client', 'project', 'person', 'decision', 'topic', 'document'));
alter table public.brain_lines drop constraint brain_lines_source_kind_check;
alter table public.brain_lines add constraint brain_lines_source_kind_check check (source_kind in ('record', 'timeline', 'meeting', 'change', 'chat', 'person', 'document'));
