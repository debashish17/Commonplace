Work package / gate: USER-FLOW-2, customers, projects and the empty office (step 3 of the owner-approved user-flow redesign, 2026-12-20)
Status: passed (unit-tested and exercised against the real server; the Postgres path is tested but skipped on this machine, no Docker)

Done:
- Shared contract: `CreateAccountRequest`, `CreateProjectRequest`, `OfficeRecords`, `DEAL_STAGES`, `RECORD_NAME_MAX` in `packages/shared/src/api/index.ts`; new `RecordKind` value `records`.
- Server: `Repo.createAccount` and `Repo.createProject` (in-memory and Postgres; the read-only eval adapter refuses them). Owner is the caller; workspace and id are the server's. Names are unique per workspace ignoring case (`DuplicateNameError`, 409 `duplicate_name`), serialised per workspace with an advisory lock. A project needs a customer of the same workspace (404 otherwise). Routes `GET /records`, `POST /accounts`, `POST /projects` (201), each broadcasting `records`.
- Bug fixed: the meeting rooms name the demo customer and project. In an organisation without them, `roomScope` narrowed matching to records that do not exist, so a meeting held in the customer room matched no commitment and no project. Rooms now narrow only to a record the workspace has.
- Web: the records store loads the workspace's own customers and projects instead of `DEMO_ACCOUNT` and `DEMO_PROJECT`, and picks one focused project and customer for the wall displays (`focusOf`). A new organisation's walls say "No customer yet" and "No project yet" instead of loading forever. Approval cards and receipts name any loaded record. A new record shows at once for its creator; status refetches only when the focus changes; slow replies cannot overwrite newer ones.
- New Customers tab (`ui/CustomersPanel.tsx`): while the office has no project it is a setup checklist (customer, project, invite a teammate in verified builds, first meeting) and the drawer opens on it; afterwards it lists customers with their projects and the two add forms.

Evidence:
- `pnpm typecheck` exit 0, `pnpm lint` exit 0.
- `pnpm test`: shared 177 passed; web 484 passed + 1 timing failure (see below); server, alone, 636 passed / 85 skipped (Postgres suites).
- Load-sensitive tests: in the combined run `web/src/ui/Notices.test.tsx > shows Demo data in mock mode` (10 s) and `server/src/indexing/jobs.test.ts > publish fences tokens...` (5 s timeout) failed; both pass alone (Notices 3/3, server suite 636/636). Neither file is touched by this work; they will matter for CI (step 5).
- New tests: server `http/records.test.ts` (4), `meetings/map.test.ts` new-organisation room case (1, failed before the fix), `accounts/postgres.test.ts` empty organisation and isolation (1, skips without Supabase); web contract suite (1, runs on the mock and on the http suite when a server is up), `api/records.test.ts` (3), `ui/CustomersPanel.test.tsx` (2).
- Headless walkthrough, `pnpm dev`, mock API then `VITE_API=http` against the real server: Customers tab lists Acme; adding Initech then "Initech rollout" shows both at once; a case-different duplicate shows "a customer named "initech" already exists"; each add makes one POST and one `GET /records` (from the room broadcast). Screenshot: scratchpad `shots3/customers-http.png`.

Deviations:
- `/records` is a new endpoint rather than listing on `/accounts` and `/projects`, so the store loads both lists in one round trip.
- Customers and projects are written directly, not through `proposed_changes`: they are the records meetings refer to, and an empty organisation has nothing for a meeting to propose against. Editing and deleting them are not included.

Files changed outside "Owns": none (owner-approved scope).

Requests: shared net contract `RecordKind` gained `records` (owner-approved redesign scope; reported because it is a shared contract).

How to verify:
- `pnpm typecheck && pnpm lint && pnpm test`
- `VITE_API=http pnpm dev`, open `/app`, Customers tab, add a customer and a project.

Open questions:
- Ask abstains about a customer that exists but has no meetings, tasks or commitments ("I don't have a record of that"). It could instead state the customer, its stage and projects, with those as sources. That changes Ask retrieval; owner decision.
- Renaming, re-staging and removing customers and projects (and who may do it) are not built.
- Meeting rooms are still the two demo rooms; a new organisation's meetings are matched across all its records. Assigning rooms to records is a separate feature.

Next: step 4 (guest demo hosted in the server, replacing `scripts/office-preview.mjs`). Not started.
