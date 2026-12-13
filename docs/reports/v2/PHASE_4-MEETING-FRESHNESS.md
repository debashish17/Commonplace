# Phase 4A.3 — Recent meeting freshness in Ask (meeting-links follow-up)

Work package / gate: V2-4A.3 meeting-freshness (`docs/v2/PHASE_4_MEETING_FRESHNESS.md`), parent V2-4A.
Prerequisite commits: `0315106` (sustained run) + `d1ad00b` (lead review scoping this task). Stopping for lead review; **V2-G4 not claimed, Phase 5 not started**.
Status: passed for the assigned correction and demonstration.

## Done

- **Reproduced first** (isolated cloud Postgres, real Ask path, sandbox-only probe): two older `project_room` meetings (4 distinct equal-structure blocked lines each, markers `OLDONE*`/`OLDTWO*`), RECENT-A in `project_room`, RECENT-B = exact acme-sync fixture in `acme_room`, and an unrelated unlinked meeting in `meeting_a`. Before the fix, "Why is the Acme Payments Integration blocked?" (as Arjun) cited RECENT-A twice plus OLD1 — RECENT-B was missed entirely.
- **Observed causes** (evidence in the probe artifact): (1) all synthetic blocked chunks had identical FTS rank (0.0760) and tied on random chunk-id order — no recency; (2) each meeting's FixtureLlm summary chunk repeats line 1 with its `Maya:` prefix, which the per-project text dedup did not recognise, so the duplicate consumed a rendered slot (RECENT-A appeared twice in the answer); (3) the per-project bucket cap (10) filled with repeated chunks of the three synthetic meetings before the fixture meeting's weaker-ranked chunks (0.0608) were admitted at all. This matches the sustained-run observation (waves 2/4 missed) mechanically.
- **Bounded product correction** (no contract, migration, approval, access or benchmark changes):
  - `apps/server/src/ask/v2/pipeline.ts`: statement dedup key now strips a leading speaker prefix (the summary-chunk duplicate collapses); admission tier (content query vs project-name fallback) is recorded per bucketed doc; for current questions (no as-of date, no resolved interval) each project's bucket is reordered by new `orderRecentStatementDocs` — tiers preserved, meetings newest-first within tier, chunks round-robin across meetings so each distinct meeting's first statement precedes any meeting's second chunk. Explicit historical questions keep admission order.
  - `apps/server/src/memory/postgres.ts` + `store.ts`: FTS ordering is now rank/score first, then `occurred_at` descending (nulls last), then id — equal-relevance hits arrive newest-first inside the retrieval limit instead of arbitrary chunk-id order. Stronger relevance still leads in both stores.
- **After-fix demonstration** (same probe, fresh DB, fixed build): "Why is the Acme Payments Integration blocked?" as Arjun cites the structured blocked task plus RECENT-B's fixture statement (own meeting id/excerpt) and RECENT-A's statement (marker excerpt) — both recent sources, no older statement, no duplicate, unrelated meeting absent. Deadline question returns the approved `2026-11-22` go-live with milestone provenance. Restricted user Zoe abstains with no marker/project leak. Links verified exact in DB: OLD1/OLD2/RECENT-A `validated-context` (project_room), RECENT-B `record-link` (acme_room fixture's milestone proposal target; approved by Arjun to move the deadline), unrelated unlinked.
- **Focused regression tests** (`meeting-freshness.test.ts`, 5 tests): both recents ahead of older repeated chunks including summary-duplicate suppression; stronger content-tier evidence stays ahead of newer fallback-only evidence; historical as-of ordering preserved (single-chunk meetings; see Limits); per-project coverage (Acme + Globex each surface their own recent statement); in-memory FTS equal-score recency with stronger-score precedence. Store is wrapped to the pre-fix id order so the pipeline behaviour is pinned independently.

## Evidence

All heavy work in Docker Cloud sandbox `sbx_001m8gx71gkcpwdnhzr24mn3ezg` only, in a disposable archive checkout of `d1ad00b` plus the scoped files, isolated port 2867, disposable migrated DB `phase4_recovery_fresh` (13 migrations + seed; created/dropped twice, before and after). Shared demo (5173/2567, demo DB) verified healthy before and after and untouched; own server stopped, port verified free, checkout removed. No local builds/tests/DB, no provider calls, no new dependencies.

- Before probe: 8/9 checks pass; `ask_why_recent_b_cited` FAIL (cited recentA ×2 + old1; duplicate `Maya:`-prefixed summary claim present). Blocked-query ranks recorded: synthetic chunks 0.0760 (tie), fixture chunks 0.0608.
- After probe: 9/9 pass; cited meetings exactly [RECENT-B fixture statement, RECENT-A statement]; approved deadline and Zoe isolation pass.
- Focused: `meeting-freshness.test.ts` 5/5 pass.
- Adjacent (`ask/v2/` + memory store/documents/history, vs the isolated DB): 17 files, 107/107 pass (includes Postgres historical 5).
- Full server suite vs the disposable DB: **604 passed / 2 failed / 15 skipped (90 files)** — the same 2 failures as the meeting-links baseline (approve error-ordering in `db/postgres.test.ts`; JWT/`profiles` FK in `http/integration.test.ts`) plus the `db/seed.test.ts` suite-level auth-FK artifact. None in touched areas. (Without `DATABASE_URL` the 5 Postgres-historical tests fall back to the older demo DB and fail on a missing Phase-3 column — environmental, not this change.)
- `pnpm typecheck` 3/3 pass. Scoped eslint on the 4 touched files: clean. Full `pnpm lint`: 39 pre-existing errors in untouched server files (same count as prior reports; none in touched files).
- The probe script/artifacts were sandbox-only verification tools and are **not committed** (outside this task's ownership); the scenario above (rooms, markers, link sources, questions) plus the committed focused tests reproduce the behaviour. Exit codes: probe 0/0, focused vitest 0, adjacent 0, typecheck 0, scoped lint 0, full suite 1 (known failures above), full lint 1 (pre-existing).

## Deviations and limits

- Link sources disclosed: only `project_room` yields room-validated links in this codebase; the second room (`acme_room`) links through the fixture's existing-record proposal (`record-link`), never from transcript text and never by expanding the account room. Both are explicit validated links created by `POST /meetings` itself, DB-verified.
- Within a tier, cross-meeting FTS rank differences (term frequency/length) no longer order rendered statement claims for current questions — recency + round-robin do. Tier precedence (content vs fallback), within-meeting order, per-project round-robin, bucket cap (10) and FTS limit (30) are unchanged; a meeting with many stronger-ranked chunks can still fill the bucket before weaker meetings are admitted (future work, not observed here once duplicates collapse).
- Historical guard is pipeline-level (unit-tested against an id-ordered store). At store level, equal-rank ties are now recency-ordered for every consumer including historical questions; statement retrieval was never date-filtered, so this does not change which historical statements are eligible, only equal-rank tie order.
- Pre-existing quirk noticed, not changed (outside ownership): `validateClaims` resolves a meeting's grounding values from its last collected chunk, so earlier chunks of a multi-chunk meeting can fail validation when their unique words are absent from the last chunk. The historical unit test uses single-chunk meetings to observe order cleanly.
- Legacy `/ask` and `retrieval/search.ts` ordering untouched.

Files changed outside "Owns": none. Changed (owned paths only): `apps/server/src/ask/v2/pipeline.ts`, `apps/server/src/ask/v2/meeting-freshness.test.ts` (new), `apps/server/src/memory/postgres.ts`, `apps/server/src/memory/store.ts`, this report.

Requests: none blocking. Lead decisions carried from earlier reports (approve error ordering, auth-FK test fixtures, schema buffer warning) remain open and untouched.
How to verify: in the sandbox checkout — `bash scripts/v2-baseline/phase4/recovery/db-setup.sh phase4_recovery_fresh`, `pnpm --filter @office/server build`, then the probe scenario in "Done" above via `POST /meetings` + `POST /ask/v2` (FixtureLlm env as in `recovery/server-env.mjs`), or simply `npx vitest run apps/server/src/ask/v2/meeting-freshness.test.ts`.
Open questions: none blocking this task; G4 acceptance remains the lead's/owner's.
Next: stop here for lead review within 4A.3. No Phase 5 started.
