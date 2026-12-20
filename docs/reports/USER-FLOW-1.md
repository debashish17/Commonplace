Work package / gate: USER-FLOW-1, accounts and entry flow (steps 1 and 2 of the owner-approved user-flow redesign, 2026-12-20)
Status: partial (code complete and unit-tested; the verified-account path is unexercised against a real Supabase on this machine)

Done:
- New branch `codex/user-flow` from `main` (9c9a38c). Nothing from `codex/office-entry` merged; its server onboarding/invitation design was re-implemented without the unused floor-plan preference.
- Shared contract `packages/shared/src/api/accounts.ts`: `Me`, `WorkspaceSummary`, `CreateWorkspaceRequest`, `RenameWorkspaceRequest`, `Team`, `InviteRequest`, `InviteCreated`, `AcceptInviteRequest` (all strict: no client-chosen workspace, user or role). `WORKSPACE_NAME` constant replaces the seed's literal.
- Server `apps/server/src/accounts/`: `AccountStore` interface, in-memory and Postgres stores, routes (`GET /me`, `POST /workspaces`, `PATCH /workspace`, `GET /workspace/team`, `POST /workspace/invites`, `POST /invites/accept`), per-account rate limit, writes refused in dev auth. `AuthVerifier.verifyIdentity` added (Dev and Supabase). The auth membership lookup now reads the same store, removing the duplicated first-membership SQL in `deps.ts`. CORS allows PATCH and sends `Vary: Origin`.
- Migration `20261220000000_workspace_invitations.sql` (server-only table, RLS on, digest only, lower-case emails).
- Web: typed route table `app/route.ts`, pure flow `app/flow.ts`, session state machine in `auth/session.ts` (token refreshes no longer change status; `/me` decides), single sign-in component `entry/SignIn.tsx`, `entry/Welcome.tsx`, `entry/Invite.tsx` (secret read from the fragment then removed from the address bar; kept across the email-confirmation round trip), placeholder `entry/Landing.tsx`, Team tab `ui/TeamPanel.tsx` (people, invitations, rename, sign out). The office bundle loads lazily, only for members. `ApiError` moved to `api/error.ts` to keep imports acyclic.
- Removed the dead M0 stub `apps/server/src/office.room.ts` (its test now checks the real room).

Evidence:
- `pnpm typecheck` exit 0; `pnpm lint` exit 0.
- `pnpm test`: web 479 passed / 4 skipped; shared passed; server alone 631 passed / 84 skipped (Postgres suites, no local DB). In the combined run `indexing/jobs.test.ts > publish fences tokens...` timed out once at 5 s under load and passed 3/3 alone: a pre-existing timing-sensitive test, not touched here.
- New tests: shared `accounts.test.ts` (4), server `accounts/store.test.ts` (4), `accounts/routes.test.ts` (7), `auth/supabase.test.ts` verifyIdentity (2), `accounts/postgres.test.ts` (3, skips without Supabase), web `app/flow.test.ts` (12), `app/App.test.tsx` (14), `ui/TeamPanel.test.tsx` (2), `auth/AuthGate.test.tsx` member guard (2).
- `pnpm dev` walkthrough in headless Chromium (dev auth): `/` landing, client-side link to `/signup` (accounts-off notice), `/office` redirects to `/app`, `/app?noao&noshadow` office ready in about 24 s with software rendering, `/?name=Arjun` developer link opens the office; no console errors. `GET /me` with `dev:Maya` returns the demo workspace; `POST /workspaces` returns 403 `accounts_disabled`.

Deviations:
- Steps 1 (web) and 2 (server) were done as one checkpoint because the web flow cannot work without `/me`.
- The five old `AuthGate supabase mode` tests were replaced, not deleted: sign-in moved from the gate to `/login`, and each behaviour (local seed sign-in, session restore, deployed email form, error stays usable, missing env named) is now asserted in `app/App.test.tsx`.
- `e2e/persistent-history.spec.ts` selector changed from the old sign-in dialog to the `/login` form; the test's steps and assertions are unchanged.
- In verified builds `/demo` shows "not available here yet" until step 4 (in-server guest demo).

Files changed outside "Owns": none (owner-approved scope covers shared contracts, server, web, migration, e2e selector, ARCHITECTURE 12.3).

Requests: none new. Adding CI (step 5) remains approved but not started.

How to verify:
- `pnpm typecheck && pnpm lint && pnpm test`
- Dev auth: `pnpm dev`, open `/`, `/signup`, `/app`, `/office`.
- Verified accounts (needs Docker): `pnpm db:start && pnpm db:reset`, then server `AUTH_MODE=supabase` and web `VITE_AUTH_MODE=supabase` with the local Supabase URL and anon key; sign up at `/signup`, create an organisation at `/welcome`, invite from the Team tab, open the link in another browser profile.

Open questions:
- Email confirmation: hosted Supabase sends the confirmation mail; `emailRedirectTo` must be in the project's allowed redirect URLs (`/welcome` and `/invite`).
- Invitations are copied by hand; sending email is a new service and needs an owner decision.

Next: step 3 (customer and project creation, empty-office checklist). Not started.
