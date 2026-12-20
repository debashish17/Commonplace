Work package / gate: USER-FLOW-5, in-app pages and navigation (redesign step 1 of the owner's second round, 2026-12-20)
Status: passed (owner review pending)

Done:
- Office screen cleaned up: the development "Asset review" link and the floating "Customise look" button are gone (`office/Hud.tsx` deleted). The review sheet still opens at `/assets/catalogue/review.html`.
- Pages inside the app, in the route table: `/app/customers`, `/app/notes`, `/app/team`, `/app/profile`. They are guarded like the office and mount the same office, so moving between them never reconnects. A page opens as a 440 px sheet over the office; × or Escape returns to it.
- Navigation: the owner's pick from the layout canvas (option B), a rail on the right edge with Office, Customers, Notes, Team (accounts builds) and Profile, icons over labels. It collapses to icons only (56 px), remembered in the browser. The guest demo has no rail.
- Right drawer: Approvals and My day only (the five cramped tabs are gone), 300 px, inside the rail. An office with no customer or project shows "Set them up", linking to Customers, instead of switching tabs.
- Profile page: name, role and organisation, the avatar look (the look editor became a form; the camera frames the avatar beside the sheet) and Sign out (moved from Team).
- Ask bar spans the gap between the left column and the drawer; the top strip re-centres while a page is open, so the sheet never covers "Book a room".
- Bug fixed (found by the showcase): the invite page put the suggested name back whenever the field was cleared, so a typed name was appended to it ("ben-mxw3…Ben"). It now suggests once.

Evidence:
- `pnpm --filter @office/web test`: 501 passed, 5 skipped. `pnpm typecheck`, `pnpm lint`: clean.
- New tests: route and guard tests for the four pages (`app/flow.test.ts`), `ui/AppPage.test.tsx` (rail items and Team only with accounts, collapse, close by × and Escape, drawer tabs and setup link, profile sign-out), invite name test (`app/App.test.tsx`).
- `PERSISTENT_HISTORY=1 npx playwright test accounts.spec.ts` against local Supabase (Docker): 1 passed (12.9 min).
- Measured in Chrome at 1280 × 665: rail 1180–1264 (collapsed 1208–1264), drawer 868–1168, ask 336–852, page sheet 728–1168, strip 376–660 with a page open; no horizontal scroll; Escape returns to `/app` still online. Screenshots: `Desktop/Commonplace-showcase/rail-*.png`.

Deviations:
- Steps 1 and 2 of the plan (clean office, pages) landed together: slimming the drawer would otherwise have removed Customers, Notes and Team with nowhere to go.

Test changes: `ui/TeamPanel.test.tsx` now asserts there is no Sign out button on the Team page (it moved to Profile, tested in `AppPage.test.tsx`). `e2e/accounts.spec.ts` follows the empty office's "Set them up" link and uses the rail instead of drawer tabs.

Files changed outside "Owns": none (owner-approved redesign).

How to verify: `pnpm dev`, sign in, use the rail; `/app/profile` previews the look on the avatar.

Open questions:
- Next step: choose the look once at first login (after creating or joining an organisation).
- Not built: meeting-only links for people outside the team (they would get a meeting, never the dashboard).

Next: owner review of the rail and pages; then the first-login look step.
