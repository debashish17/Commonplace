-- Demo seed rows for the isolated Phase 4A.3 database, mirroring
-- apps/server/src/db/seed.ts (which needs the Supabase Auth Admin API and
-- cannot run against a plain DB): the shared demo records
-- (packages/shared/src/demo/index.ts) with the stable ids, owned by the
-- seeded profile UUIDs below (DevAuth resolves dev:Maya/dev:Arjun to
-- these ids through the profiles table). Applied AFTER all migrations.
INSERT INTO auth.users (id) VALUES
  ('a0000001-0001-4001-8001-000000000001'),
  ('a0000002-0002-4002-8002-000000000002')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.workspaces (id, name) VALUES ('northwind-demo', 'Northwind Software')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, name) VALUES
  ('a0000001-0001-4001-8001-000000000001', 'Maya'),
  ('a0000002-0002-4002-8002-000000000002', 'Arjun')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.memberships (workspace_id, user_id, role) VALUES
  ('northwind-demo', 'a0000001-0001-4001-8001-000000000001', 'member'),
  ('northwind-demo', 'a0000002-0002-4002-8002-000000000002', 'member')
ON CONFLICT (workspace_id, user_id) DO NOTHING;

INSERT INTO public.accounts (id, workspace_id, name, deal_stage, owner_id) VALUES
  ('ac0e0001-0001-4001-8001-000000000001', 'northwind-demo', 'Acme Corp', 'Implementation',
   'a0000001-0001-4001-8001-000000000001')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.contacts (id, workspace_id, account_id, name, role) VALUES
  ('ac0e0002-0002-4002-8002-000000000002', 'northwind-demo',
   'ac0e0001-0001-4001-8001-000000000001', 'Alex Morgan', 'Operations manager')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.projects (id, workspace_id, account_id, name, owner_id) VALUES
  ('ac0e0003-0003-4003-8003-000000000003', 'northwind-demo',
   'ac0e0001-0001-4001-8001-000000000001', 'Acme Payments Integration',
   'a0000002-0002-4002-8002-000000000002')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.milestones (id, workspace_id, project_id, name, target_date, status, source_meeting_id) VALUES
  ('ac0e0004-0004-4004-8004-000000000004', 'northwind-demo',
   'ac0e0003-0003-4003-8003-000000000003', 'Go-live', '2026-11-15', 'upcoming', NULL)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.tasks (id, workspace_id, project_id, account_id, title, owner_id, due_date, status, blocked_reason, source_meeting_id) VALUES
  ('ac0e0011-0011-4011-8011-000000000011', 'northwind-demo',
   'ac0e0003-0003-4003-8003-000000000003', NULL, 'Fix webhook signature validation',
   'a0000001-0001-4001-8001-000000000001', '2026-11-14', 'blocked', 'Waiting on the vendor fix', NULL),
  ('ac0e0012-0012-4012-8012-000000000012', 'northwind-demo',
   'ac0e0003-0003-4003-8003-000000000003', NULL, 'Write integration test suite',
   'a0000002-0002-4002-8002-000000000002', '2026-11-20', 'in_progress', NULL, NULL),
  ('ac0e0013-0013-4013-8013-000000000013', 'northwind-demo',
   'ac0e0003-0003-4003-8003-000000000003', NULL, 'Prepare Acme onboarding guide',
   'a0000001-0001-4001-8001-000000000001', '2026-11-21', 'todo', NULL, NULL)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.commitments (id, workspace_id, account_id, text, due_date, linked_task_id, linked_milestone_id, source_meeting_id) VALUES
  ('ac0e0021-0021-4021-8021-000000000021', 'northwind-demo',
   'ac0e0001-0001-4001-8001-000000000001', 'Go-live by 15 Nov', '2026-11-15', NULL,
   'ac0e0004-0004-4004-8004-000000000004', NULL)
ON CONFLICT (id) DO NOTHING;
