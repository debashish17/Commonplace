Work package / gate: USER-FLOW-4, entry-flow e2e tests and CI (step 5 of the owner-approved user-flow redesign, 2026-12-20)
Status: partial (the dev-stack specs pass locally; the Supabase spec and the workflow have not run yet: no Docker here, and the branch is not pushed)

Done:
- `e2e/entry.spec.ts` (default stack: dev auth, real server): the landing page's links, the accounts-off notice on `/signup` in dev builds, `/office` redirecting to `/app`; and the guest demo with two visitors. Guest A joins its room, processes the Acme meeting and approves, and the tour ticks. The real office returns 404 for A's meeting. Guest B gets a different `demo-…` workspace, is alone in its room, has nothing to approve, and resumes the same copy after a reload.
- `e2e/accounts.spec.ts` (Supabase stack, `PERSISTENT_HISTORY=1`; skips itself elsewhere). An owner signs up at `/signup`, names an organisation at `/welcome` and lands in `/app` online in their own room. The setup checklist adds a customer and a project, and the Team tab creates an invitation link. The teammate opens the link signed out, creates the invited account, joins, and both see each other in the room. The teammate sees the customer and project, and no invite controls.
- `.github/workflows/ci.yml`, three jobs with no secrets: `checks` (typecheck, lint, unit tests one package at a time, script tests, build); `supabase` (local Supabase in Docker, migrations and seed, server suites that fail the job if any database suite skips, then `accounts.spec.ts` and `persistent-history.spec.ts` on the Supabase stack); `e2e` (`pnpm test:e2e`). Failure artifacts kept 7 days; runs on pull requests, pushes to `main` and by hand.
- Timing-sensitive unit tests (USER-FLOW-2): they only exceed their timeouts when every package's suite runs at once, so CI runs packages one at a time instead of loosening the tests.
- ARCHITECTURE 12.7 describes CI.

Evidence:
- `npx playwright test entry.spec.ts accounts.spec.ts` (local, SwiftShader): 2 passed (landing 2.6 s, two-guest demo 1.8 min), 1 skipped (accounts: no Supabase here), exit 0. No ports left open.
- New specs type-check under strict TypeScript (scratchpad tsconfig with the server's node types).
- `pnpm build` exit 0; `pnpm test:scripts` 12 passed; the workflow file parses (js-yaml from the workspace): jobs checks (9 steps), supabase (11), e2e (7).

Deviations:
- The full `pnpm test:e2e` suite was not run on this laptop after the redesign: earlier the calls spec alone hit the 15-minute limit here. CI's `e2e` job will be its first full run. Every existing spec opens the office through `/?name=…&noao&noshadow`, which the new router still sends to the office.
- The Supabase spec reuses the existing `PERSISTENT_HISTORY=1` stack switch in `playwright.config.ts` rather than adding a second one.

Files changed outside "Owns": none (owner-approved scope).

Requests:
- Owner: GitHub Actions minutes. The repository must stay private (Mixamo assets), and private repositories spend the account's Actions minutes; the `e2e` job is the long one (likely 30-90 minutes per run under software rendering). It can be limited to pushes to `main` if minutes run short.
- Uses the public actions `actions/checkout@v4`, `actions/setup-node@v4` and `actions/upload-artifact@v4`; no new package dependency.

How to verify:
- `npx playwright test entry.spec.ts` (default stack).
- With Docker: `pnpm db:start && pnpm db:reset`, then `PERSISTENT_HISTORY=1 npx playwright test accounts.spec.ts persistent-history.spec.ts`.
- Push the branch (owner's call) and open a pull request: the three CI jobs run.

Open questions:
- The first CI run is where the Supabase job and the full e2e suite are proven; expect a round of fixes if a runner difference shows up.
- Whether to make CI a required check on `main` (a GitHub setting, owner's call).

Next: the redesign's five steps are complete on `codex/user-flow`; owner review, then pushing the branch and opening a pull request (owner's call). The old `codex/office-entry` branch is untouched and can be deleted on the owner's word.
