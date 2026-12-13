-- Minimal auth scaffolding for a plain disposable database inside the
-- already-running sandbox Supabase instance (the Phase 3 isolated-check
-- pattern): the office migrations FK-reference auth.users and a few
-- policies call auth.uid(); the app itself uses public.request_user_id().
-- Roles (authenticator/authenticated/service_role) are cluster-wide in
-- the Supabase image and already exist. Applied BEFORE the migrations.
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users (id UUID PRIMARY KEY);
CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID
  LANGUAGE sql STABLE
  AS $$ SELECT NULL::UUID $$;
