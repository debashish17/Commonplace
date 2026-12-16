-- Consolidation-run synthetic personas (disposable DB only, applied AFTER
-- db-setup.sh seed): HTTP auth for unknown dev names resolves to the
-- legacy id `dev-<lowercased-name>` (DevAuth only resolves DEMO_PEOPLE
-- names to profile UUIDs), and memberships.user_id is TEXT with no FK,
-- so the token-fetcher identities are made workspace members by their
-- legacy ids. Synthetic harness identities only; dev auth, no secrets.
INSERT INTO public.memberships (workspace_id, user_id, role) VALUES
  ('northwind-demo', 'dev-sus-g0-lead', 'member'),
  ('northwind-demo', 'dev-sus-g1-lead', 'member'),
  ('northwind-demo', 'dev-sus-g2-lead', 'member'),
  ('northwind-demo', 'dev-sus-g3-lead', 'member'),
  ('northwind-demo', 'dev-sus-63', 'member'),
  ('northwind-demo', 'dev-sus-73', 'member'),
  ('northwind-demo', 'dev-sus-83', 'member'),
  ('northwind-demo', 'dev-sus-93', 'member')
ON CONFLICT (workspace_id, user_id) DO NOTHING;
