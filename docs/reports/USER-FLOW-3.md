Work package / gate: USER-FLOW-3, guest demo hosted in the server (step 4 of the owner-approved user-flow redesign, 2026-12-20)
Status: passed (unit-tested; two-visitor walkthrough against the real server in dev auth; not yet run behind a deployed proxy)

Done:
- Server `apps/server/src/demo/`: `GuestDemos` registry and `wireGuestDemos`/`mountGuestDemos`. `POST /demo/sessions` creates a private copy of the demo office in the process: in-memory repo, bookings, notes, board, receipts, memory and jobs under workspace `demo-<uuid>`, the fixture AI, no database, no calls, account writes refused. Each copy runs its own instance of the existing `httpRoutes`; no route was changed for guests.
- Guest bearer token `demo.<secret>.<person>` (shared `demoToken`/`parseDemoToken`, `DemoSession`). Guest requests are routed to their copy ahead of the normal routes; an ended or unknown copy answers `401 demo_expired` and never reaches the real office. The room verifies guest tokens first; `OfficeRoom.ephemeral` stops guest rooms writing chat and live transcripts to the database.
- Limits: `DEMO_GUESTS` copies at once (default 30, `503 demo_full`; `0` turns the feature off), 60 minutes each, ended after 20 idle minutes with nobody in the room (swept every minute, its room closed), 5 starts per address per 10 minutes (`429`).
- Web: `/demo` uses a guest copy whenever the web talks to a server (`VITE_API=http`), in every auth mode; the mock build keeps the local office. `auth/demo.ts` keeps the secret in sessionStorage (a reload resumes the same copy), shares one in-flight start, and lends its token and workspace only while the page is open. `entry/Demo.tsx` shows the office with a tour: process the meeting, approve, ask, switch person. Each step ticks from what the visitor did. It shows the time left and links to Create your office. When the copy is full, rate limited or ended, the page says so and offers to start again. `DemoUnavailable` is gone.
- Bug fixed (from step 1): the room join always named the demo workspace, so members of a real organisation were refused by the room ("workspace mismatch") and had no live office. `currentWorkspaceId()` now sends the guest copy's or the member's own workspace.
- Bug found and fixed during the walkthrough: React's development double mount started two copies per visit; the second replaced the first mid-load and broke the room join, and each visit used two of the capacity and rate-limit slots.
- The old branch's `scripts/office-preview.mjs` (a proxy spawning a server process per guest, 8 at most) is not brought over; it never existed on main.

Evidence:
- `pnpm typecheck` exit 0, `pnpm lint` exit 0.
- Tests: shared 178 passed; web 492 passed / 5 skipped; server 642 passed / 85 skipped (Postgres suites).
- New tests: server `demo/guests.test.ts` (6: isolation from the real workspace, isolation between guests, refused account writes and unknown people, expiry answers `demo_expired`, capacity, per-address limit, off switch, idle sweep with occupancy, room verifier and `ephemeral`); web `entry/Demo.test.tsx` (6: token and workspace only while open, one copy on a double mount, resume after reload, tour ticks and person switch, full server and retry, expiry and restart); `auth/session.test.ts` member workspace (1); shared guest token round trip (1).
- Walkthrough (`VITE_API=http pnpm dev`, headless Chromium): guest A ready in about 25 s (software rendering), online in its own room. It processed the Acme meeting and approved all four updates; Ask answered from the copy (go-live 22 Nov, webhook fix owned by Arjun). The switch to Arjun came back online; all four tour steps ticked. Guest B got a different `demo-…` workspace with nothing pending. The real workspace had `{"changes":[]}` throughout. The only console error is the designed `503 v2_disabled` from `/ask/v2` when V2 is off (Ask falls back to the legacy answer). Screenshot: scratchpad `shots5/guest-a.png`.

Deviations:
- Hosted in the API server rather than the static web host: the copy must live where the room and the routes are.
- The per-address limit uses Express's `req.ip`. Behind a proxy (Fly) every guest shares the proxy's address unless `trust proxy` is configured, so the limit then becomes a global 5 starts per 10 minutes. See open questions.

Files changed outside "Owns": none (owner-approved scope).

Test changes: `apps/web/src/net/connection.test.ts` mocks `auth/session.js`; the mock gained `currentWorkspaceId` (the room join now asks for it). No assertion changed.

Requests: shared contract additions `DemoSession`, `DemoSecret`, `DEMO_TOKEN_PREFIX`, `demoToken`, `parseDemoToken` (owner-approved scope). New server env `DEMO_GUESTS` (documented in `.env.example`).

How to verify:
- `pnpm typecheck && pnpm lint && pnpm test`
- `VITE_API=http pnpm dev`, open `/demo` in two browser profiles; process, approve, ask, switch; `curl -H "Authorization: Bearer dev:Maya" "localhost:2567/proposed-changes?status=pending"` stays empty.

Open questions:
- Deployment: set Express `trust proxy` for the host (one hop on Fly) so the per-address limit sees visitors, not the proxy. It is a one-line, host-specific setting; it should land with the deployment work.
- Capacity: 30 copies is a guess; each is a small in-memory dataset plus a room. Measure on the deployed machine.
- A copy's room is closed when it ends; the visitor's page then shows the ended screen at its expiry time, but an idle-ended copy (tab left in the background for 20+ minutes with the room dropped) only shows errors until reload.

Next: step 5 (entry-flow e2e tests and GitHub Actions CI; CI must also deal with the two load-sensitive unit tests noted in USER-FLOW-2). Not started.
