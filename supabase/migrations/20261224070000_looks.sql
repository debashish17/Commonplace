-- M9: how each person looks in the office (a body and colours; see packages/shared people/look.ts).
-- Written by the office server when someone saves their character; readable like the rest of people.
alter table public.people add column look jsonb;
