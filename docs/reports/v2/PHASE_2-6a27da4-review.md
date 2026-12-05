# Review of historical Ask 6a27da4

2026-12-05. Status: backend progress accepted; usable panel demonstration and database integration remain incomplete.

Independent run: `vitest run src/ask/v2 --maxWorkers=2` passes 48 tests across 6 files. Separate historical projections remove the previous direct mutation of current milestone records. In-memory snapshot reads now exist. Prior model-spend ledger unchanged; no paid calls.

Reviewer added the small missing `PostgresRepo.snapshots` read with the existing `withUser` authorization/RLS path, workspace predicate and actual snapshot columns. No migration, no new dependency, no hosted settings changes. Typecheck/lint checked separately. Real Postgres execution still requires integration evidence; code existence is not live verification.

Product outcome is NOT yet demonstrated: no dev server/browser run or screenshot was performed by the builder. Alpha/Beta live only in a patched unit-test scenario. Default web mock V2 API throws v2_disabled, so the report's generic `pnpm dev` instructions do not establish a working historical Ask panel. This is the same milestone, not permission to mark it done or start a different feature.

Remaining material history integration concerns for the same milestone: snapshot availability is computed across the whole workspace, while coverage still derives from primary-target audits. An unrelated snapshot must not hide another project's gap. Supporting provenance currently picks the latest approval before the query, which may predate a later snapshot or patch a different field; the citation must actually establish the returned date. Snapshot table/row/workspace scope must match the target. Preserve conservative unknowns when this cannot be established.

Next: complete route-to-panel integration with a reproducible development dataset, exercise actual questions in a browser, and report what can really be opened. No more helper-only completion reports. Production DB/browser gates remain explicit if unavailable.
