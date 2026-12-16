# Phase 4A.3 — preserve citations from long meetings (meeting passages)

Work package / gate: V2-4A.3 meeting-passages (`docs/v2/PHASE_4_MEETING_PASSAGES.md`), parent V2-4A.
Prerequisite commit: `4f2bc2d` (lead scoping). Stopping for lead review; **V2-G4 not claimed, Phase 5 not started**.
Status: passed for the assigned correction and demonstration.

## Done

- **Root cause (three last-wins sites, all now passage-aware):**
  `validateClaims` in `ground.ts` keyed collected evidence by `sourceType:sourceId`, so a meeting's grounding values came from its last collected chunk — earlier passages' claims failed lexical support and were dropped, while a claim citing a fabricated excerpt could pass on the last chunk's words because `sourceId`+revision matched. `StructuredFacts.statementText` (pipeline) kept one text per meeting (last chunk), so `verifyAssertion` rejected valid earlier-passage excerpts. The model-assertion path in `pipeline.ts` (`byKey`) likewise resolved every meeting citation — revision check and rendered excerpt/offsets — against the last passage.
- **Bounded product correction** (no shared-contract, migration, approval, access, benchmark or dependency changes):
  - `ground.ts`: new exported `findCollectedEvidence` resolves a citation to the actual collected passage by sourceType+sourceId+revision plus exact `excerpt`/`startOffset`/`endOffset` where supplied. `validateClaims` supports claim text only from the cited passages' values — passages of one meeting are never pooled into one word bag, and a fabricated/wrong-passage excerpt, mismatched offsets or revision fails even when the meeting id was retrieved.
  - `assertions.ts`: `statement` verification requires the excerpt to be a verbatim slice of ONE authorised passage of the subject meeting cited at that passage's revision (spanning excerpts, words pooled across passages, and another meeting's excerpt all reject).
  - `pipeline.ts`: `StructuredFacts.statementText: Map<meeting,string>` replaced by `statementPassages: Map<meeting, {text, revision}[]>` (internal interface; only pipeline constructs it). Model-assertion lookup groups collected evidence per source and, for statement assertions, selects the revision-matching passage that actually contains the excerpt, so rendered citations carry that passage's exact excerpt/offsets. Claim consolidation keys now include excerpt/offsets, so distinct passages of one meeting are not merged as duplicates. Retrieval, freshness ordering, bucket caps, rendering slices, structured approvals and historical projection are unchanged.
- **Regression tests** (`meeting-passages.test.ts`, 12 tests): unit passage binding (earlier passage kept; wrong-passage text, fabricated excerpt, wrong offsets/revision, and cross-passage pooled words rejected); `verifyAssertion` per-passage excerpt+revision binding (earlier passage accepted, later-revision citation of it rejected, spanning/pooled/other-meeting excerpts rejected); real Ask (`askV2Question`, in-memory repo/store) over a synthetic long meeting with two distinct passages plus another linked meeting — current and explicit historical (as-of) questions keep every passage with exact excerpt/offsets/revision; model wrong-passage/fabricated statements are rejected while grounded passages and the structured milestone date remain.

## Concrete before/after (Postgres product check)

Same sandbox-only probe, built server + disposable Postgres + FixtureLlm (no provider calls): acme-sync fixture meeting submitted and its milestone change approved by Arjun (deadline `2026-11-22`), then a long synthetic meeting submitted last with two distinct blocked passages (markers `zephyrledger` early, `quillpatched` late). Ask (Arjun): "Why is the Acme Payments Integration blocked?"

- **Before (`4f2bc2d`, probe 8/11):** answer = blocked task + only the late long-meeting passage (`quillpatched`). The early `zephyrledger` passage was suppressed, and the fixture meeting's own multi-chunk statement was suppressed the same way.
- **After (probe 11/11, run twice):** answer = blocked task + early passage (`zephyrledger`, own excerpt/offsets, no `quillpatched` in its excerpt) + fixture meeting statement (webhook, cited to the fixture meeting id) + late passage (`quillpatched`, own excerpt). Each long-meeting citation carries only its own marker. Follow-up "When is the go-live milestone due…?" still returns `2026-11-22` with the milestone reference — the original approved deadline retained from the structured record, not from any passage.

## Evidence

All heavy work in Docker Cloud sandbox `sbx_001m8gx71gkcpwdnhzr24mn3ezg` only, in a disposable `git archive` checkout of `4f2bc2d` plus the scoped files, isolated port 2867, disposable migrated DB `phase4_recovery_passages` (13 migrations + seed; created/dropped repeatedly, dropped at the end). Shared demo (2567 health) verified healthy before/after and untouched; own server stopped, port verified free, checkout/probe removed. No local builds/tests/DB, no provider calls, no new dependencies.

- Before-fix sandbox runs (new tests against `4f2bc2d` code): integrated Ask tests 3 failed (early passage missing in current, historical and model-rejection scenarios); `validateClaims` unit tests 2 failed — earlier-passage claim dropped, and a fabricated-excerpt claim **kept**.
- Focused: `meeting-passages.test.ts` 12/12 pass.
- Adjacent (`apps/server/src/ask/v2/` vs the disposable DB): 15 files, **108/108 pass** (includes Postgres historical 5/5; without `DATABASE_URL` those 5 fall back to the older demo DB and fail environmentally, as in prior reports).
- Full server suite vs the disposable DB: **616 passed / 2 failed / 15 skipped (91 files)** — the same 2 failures as the meeting-freshness baseline (approve error-ordering in `db/postgres.test.ts`; JWT/`profiles` FK in `http/integration.test.ts`) plus the `db/seed.test.ts` suite-level artifact; 604 baseline + 12 new tests = 616. No failure in touched areas.
- `pnpm --filter @office/server typecheck`: pass. Scoped eslint on the 4 touched files: clean (exit 0). Full server lint: 39 pre-existing errors in untouched files (same count as prior reports; none in touched files).
- Postgres probe: before 8/11, after 11/11 (twice). The probe script/artifacts were sandbox-only verification tools and are **not committed** (outside this task's ownership); the committed focused tests above reproduce the behaviour. Exit codes: focused/adjacent/typecheck/scoped-lint/probe-after 0; probe-before checks 8/11 by design; full suite 1 and full lint 1 (known pre-existing, above).

## Deviations and limits

- A bare meeting citation without excerpt/offsets (e.g. the change-source meeting summary collected during target loading, which no claim currently renders) resolves to the first revision-matching collected entry; every rendered statement citation carries exact excerpt/offsets and binds strictly. Model statement assertions always resolve through the excerpt-containing passage.
- Retrieval/admission behaviour is unchanged: per-project bucket cap (10), freshness ordering, and the rendered statement slice (3 single-project / 2 per-project) still bound which passages reach grounding. This task fixes validation/binding for admitted passages; it does not widen admission (the probe submits the long meeting last/freshest so both passages are admitted and rendered).
- Historical (as-of) statement retrieval eligibility and store ordering are unchanged; earlier passages now also survive validation on the historical path (unit/integrated tests cover this with multi-chunk meetings, replacing the single-chunk workaround noted in the freshness report).
- `emitRetrievedEvidence` (measurement observer) still dedupes by source for its content-free snapshot; frozen evaluations untouched.

Files changed outside "Owns": none. Changed (owned paths only): `apps/server/src/ask/v2/ground.ts`, `apps/server/src/ask/v2/pipeline.ts`, `apps/server/src/ask/v2/assertions.ts`, `apps/server/src/ask/v2/meeting-passages.test.ts` (new), this report.

Requests: none blocking. Lead decisions carried from earlier reports (approve error ordering, auth-FK test fixtures, schema buffer warning) remain open and untouched.
How to verify: in the sandbox checkout — `bash scripts/v2-baseline/phase4/recovery/db-setup.sh phase4_recovery_passages`, `DATABASE_URL=…phase4_recovery_passages npx vitest run apps/server/src/ask/v2/meeting-passages.test.ts apps/server/src/ask/v2/postgres.historical.test.ts`, `pnpm --filter @office/server typecheck`, scoped eslint on the four touched files.
Open questions: none blocking this task; G4 acceptance remains the lead's/owner's.
Next: stop here for lead review within Phase 4. No Phase 5 started.
