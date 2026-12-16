# Phase 4 server checks — 14 December 2026

The two outstanding test failures and the seed suite setup error are resolved. Phase 4 remains open.

## Changes

The approval check is shared by the two repositories. A blocked legacy update with no target and no review metadata returns the missing-record error. Proposals with conflicts, evidence issues or unresolved fields still require clarification. Both paths leave the record pending and produce no approval audit. The existing Postgres regression is unchanged.

The earlier disposable database received application writes while a separate Supabase Auth service created users in the demo database. Using the same isolated Supabase project for both made the seed and JWT checks pass on the original code. The recovery README now distinguishes stub-based load probes from full Auth tests.

The offline Ask replay and expansion test use typed task views and typed answers. Removed an unused workspace override, a hardcoded personal SSH check and unrelated ledger logging from the offline runner. It reports its in-memory limitation and writes to a repository-relative artifact. Existing citation assertions remain in place.

## Evidence

Docker Cloud medium machine, isolated checkout from 0dc56cf with the scoped edits. Local Supabase CLI 2.122.0 with Auth on 55321 and Postgres on 55322. No model calls. The isolated stack and checkout were removed after verification.

- Before approval repair, the three original problem suites returned 19 passes, one failure and three skips. Only the missing-target error failed.
- After repair, five focused suites returned 33 passes and three skips. The server suite passed 91 files with 621 passed and 13 skipped in 133 seconds.
- Server lint then identified 39 errors in two evaluation files. After their cleanup, all seven expansion tests, offline paired replay, server typecheck, full server lint and server build passed. The replay cited the meeting only with expansion enabled. The entire suite was run before the evaluation-only cleanup.

The current cloud host exposed no NVIDIA device or render node. Separate load generation, hardware graphics measurements and real meeting media remain unverified by this work. No Phase 5 start or deployment.
