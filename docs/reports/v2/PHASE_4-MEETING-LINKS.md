# Phase 4A.3 product repair — concurrent meetings in project memory

Work package / gate: V2-4A.3 meeting-links repair (`docs/v2/PHASE_4_MEETING_LINKS.md`), parent V2-4A, prerequisite `8b703ad`. Stopping for lead review; **V2-G4 not claimed, Phase 5 not started**.
Status: passed

## Done

- **Resolution (routes):** `POST /meetings` now resolves project links only from authorised, unambiguous evidence, computed from the claims-scoped snapshot: (a) validated room context — `ROOM_RECORDS[zoneId]` naming a project present in the snapshot (`confidence: explicit`, `source: validated-context`); (b) an existing proposal target's project — milestone/task directly, commitment via its linked milestone/task, `task_create` via its proposed `projectId` (`explicit` / `record-link`). Multiple distinct validated projects per meeting are supported; duplicates collapse. No fuzzy transcript matching, no account→all-projects expansion, no booking-derived link (the shared `Booking` schema carries no project id; its zone is already validated equal to the submitted zone). Unresolved contexts pass no links and stay unlinked. A link scopes Ask retrieval only and grants no access.
- **Atomic persistence:** links travel on `MeetingInput.entityLinks` into `saveMeetingWithChanges`. Postgres inserts validated, de-duplicated `entity_links` rows (in-workspace entity re-checked) inside the same transaction as meeting + proposals + indexing job, before worker visibility; a same-key loser returns before inserting, so replay/concurrent submissions create no duplicate links. `createMeeting` (fallback path) persists links the same way. In-memory parity: `InMemoryRepo` validates/normalises identically and mirrors into the memory store through a sink wired in `deps.ts` (`addLink`/`registerSource` unchanged), before the job is enqueued. Stale/conflicting approval guards untouched — no approval error semantics changed.
- **Probe:** `combined-workload.mjs` now requires the exact link per meeting (k1 target-derived `record-link`, k2 room+target deduped to one, k3 unrelated unlinked, k4/k5 synthetic statements room-derived `validated-context` — all to the demo project, never seeded), each marker only in its own meeting's evidence, and a second authorised user (Arjun) retrieving both synthetic meetings by exact source ID with correct excerpts, the unrelated meeting excluded, the fresh approved value (2026-11-22) with milestone provenance, and non-member Ask abstaining without leak. Retry, concurrent approval, stale, restart phases retained.

## Evidence

All heavy work in Docker Cloud sandbox `sbx_001m8gx71gkcpwdnhzr24mn3ezg` only: separate checkout (`~/phase4-links-work` from `8b703ad` + scoped files), server port 2767, disposable migrated DB `phase4_recovery_links` (13 migrations + seed; dropped after, demo containers untouched). No local builds/DB/tests/browsers, no provider/Bedrock calls, no credentials in artifacts (grep-checked).

- Typecheck: `pnpm typecheck` — 3/3 packages pass.
- Focused tests: `meetings-phase3.test.ts` + `indexing.test.ts` + `memory/store.test.ts` — 16 passed (incl. 4 new HTTP link tests: target-derived, room-derived, unresolved-unlinked ×2 contexts, concurrent single-link; 2 new repo tests: dedupe/unknown/unresolved + sink mirror, concurrent winner-only).
- Postgres focused: `postgres.test.ts` vs migrated DB — 12 passed (incl. new transactional link test), 1 skipped, 1 failed: the pre-existing approve error-ordering failure from the recovery report (defect 3), unchanged and out of scope.
- Full server suite vs disposable DB: **569 passed / 2 failed / 15 skipped (87 files)** — the same 2 failures + seed.test suite-level auth-FK artifact as the `b2aa97a` baseline (562 passed then; +7 new tests). Summary in `docs/benchmarks/v2/phase4-links/db-checks.txt`.
- Lint: eslint on all touched server files — clean (exit 0).
- Combined probe (100 clients, real API + indexing worker, FixtureLlm): **41 pass / 0 fail / 1 gap / 1 observed**, ~69 s. `entity_links_exact_per_meeting`, `ask_v2_second_user_retrieves_both_linked_meetings` (both source IDs, excerpts contain only their own marker), `ask_v2_excludes_unrelated_unlinked_meeting`, `ask_v2_fresh_approved_value_with_provenance` (2026-11-22 + milestone citation), `ask_v2_non_member_no_leak` (200 `abstained`, zero claims/leak) all pass. Gap: arbitrary transcripts extract 0 proposals under FixtureLlm (pre-existing). Observed: legacy `/ask` still cites no submitted meetings (pre-existing, out of brief scope — Ask V2 is the target path).
- Artifacts: `docs/benchmarks/v2/phase4-links/{combined.json,combined.log,db-setup.log,db-checks.txt}`. Earlier artifacts untouched.

## Deviations

- Account rooms (`acme_room`) produce no link by themselves; a fixture meeting there links only through its targets' project. This is deliberate (never expand an account to its projects).
- `apps/server/src/memory/store.ts` needed no change: the in-memory sink reuses its existing validated `addLink`/`registerSource`.

Files changed outside "Owns": none.
Requests: none blocking. Recovery-report lead decisions (web end-meeting idempotency key, approve error ordering, schema buffer size) remain open and untouched.
How to verify: in the sandbox checkout — `bash scripts/v2-baseline/phase4/recovery/db-setup.sh phase4_recovery_links`, `pnpm typecheck`, focused vitest files above, `DATABASE_URL=…phase4_recovery_links node scripts/v2-baseline/phase4/recovery/combined-workload.mjs --port 2767 --clients 100 --commit <sha> --out docs/benchmarks/v2/phase4-links/combined.json` (see recovery README run order).
Open questions: none blocking this repair.
Next: lead review at G4. No phase advancement.
