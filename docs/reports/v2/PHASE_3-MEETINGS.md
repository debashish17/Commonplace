# Phase 3 — reliable meeting extraction (V2-3A, tasks 3A.1–3A.3)

**Work package / gate:** V2-3A meeting extraction, stopping at **V2-G3 for review** (not declared passed here)
**Status:** partial — implementation complete and verified as below; G3 decision is the owner's.
**Prerequisite:** owner-approved Phase 3 (2026-12-12) after the G2 assessment (`PHASE_2-G2-ASSESSMENT.md`), G2 checks explicitly deferred. Master plan §Phase 3 / §5 (extraction F1 ≥85% target), ARCHITECTURE §7 + §12.5.
**Coder model:** Ember (`muse-ember-1.1`) only. Provider calls: live evaluation only (journalled, below); the running demo on `:5173`/`:2567` was never touched — manual browser evidence used a separate stack on `:5199`/`:2599`, since stopped.

## Done

- **Contract (shared, additive/backwards-compatible):** `EvidenceSpan` (verbatim quote + exact offsets + optional speaker; no timestamps), `UnresolvedField`, `ProposalKind` (`suggestion|decision|commitment`) on extraction items and `ProposedChange`; `Decision.evidence`; `Meeting.clientRequestId` + `MeetingCreate.idempotencyKey`; `approvalBlockers(change, pendingIds?)`, `spanMatchesTranscript`, `groundEvidenceSpans`, `speakerAtOffset` (`packages/shared/src/api/index.ts`). Legacy fixture shapes unchanged: the exact four-change Acme output still compares equal in the untouched pipeline/map tests.
- **Grounding (lead-review blocker incorporated):** evidence is required for every arbitrary transcript — including an extraction that omits all optional fields — with the sole exemption of the explicit Acme fixture (route-flagged `legacyFixture`, or the exact fixture transcript). Quotes are re-anchored to exact offsets against the original transcript; invented/altered quotes fail, retry once with specifics, then the item is dropped. Field values are grounded against the item's own evidence: owners only via the quote's speaker/name, dates only via a date stated in the quote (ISO or "22 November 2026" forms); unsupported owners/dates are stripped and marked unresolved, unsupported milestone dates drop the item. Verified against the lead's exact reproduction (task with `ownerName: Arjun`, `dueDate: 2027-09-15`, no evidence → dropped; same with exact quote → stripped + unresolved, nothing invented approvable).
- **Mapping:** duplicate mentions collapse to one proposal (evidence merged); conflicting proposals (same target/field, different value — within a meeting or against still-pending ones) are flagged both ways with `conflictsWith` + unresolved `conflict`; suggestions keep `kind: suggestion` (never silently decisions) and always need review; unknown owners/dates/targets stay unknown and are labelled.
- **Approval safety:** `approvalBlockers` blocks approval of conflicting proposals and unresolved-target updates in the UI (disabled + reason), the mock, and both repos (`ApprovalBlockedError` → HTTP 409 `approval_blocked`); rejecting one conflict side unblocks the other. Stale-revision guards unchanged; approval alone applies changes; rejection leaves records untouched (tested).
- **Replay (lead-review blocker incorporated):** keyed submissions are atomic and single-winner in both repos — Postgres: meeting + proposals + index jobs in one transaction (`ON CONFLICT DO NOTHING` on `(workspace_id, client_request_id)`); in-memory: check-and-insert with no await between. Concurrent losers return the winner's meeting and original proposal ids and save nothing; sequential replays short-circuit before extraction. Independent meetings (new/no key) are never suppressed. Migration `20261212000000_phase3_meeting_evidence.sql` adds nullable columns + the partial unique index; existing RLS unchanged.
- **Indexing:** unchanged lifecycle now exercised end-to-end for Phase 3: transcript → `meeting` job, approval → record-class job at the new revision, rejection → no job (tested against `InMemoryJobBackend`).
- **UI (product workflow, not just tests):** Approvals drawer gains a paste-a-transcript form (one idempotency key per attempt text, kept across retries), kind badges, exact supporting quotes with speakers, “Needs clarification: …” lines, conflict/blocker notes with Approve disabled. The mock API gained a deterministic offline extractor for plain speaker lines (evidence-carrying, suggestion-aware) so the workflow also works offline; the server+LLM path is primary.
- **Prompt:** extraction adapter now requires verbatim evidence quotes, kind discipline by item type, unresolved marking instead of guessing, both sides of conflicts, and single extraction of duplicates.

## Evidence

- **Labelled evaluation (3A.1):** 6 dev + 6 unseen synthetic cases (`apps/server/src/meetings/cases.ts`) with field-aware scoring (`scoring.ts`: item F1, kind, owner/date accuracy + invented rates, suggestion-as-decision, span validity). Gold quotes verified verbatim by test.
- **Live Ember evaluation (final all-split run, 13 transport attempts; journal `docs/benchmarks/v2/phase3-live-journal.jsonl`, 24 pre-dispatch lines across the three journalled runs; results `docs/benchmarks/v2/phase3-live-results.json`):**
  - **Unseen (gate-relevant): F1 0.889 (tp 8 / fp 2 / fn 0) — meets the ≥85% target; kind accuracy 1.0, suggestion-as-decision 0, invented owners 0, invented dates 0, evidence items 7/7, span validity 11/11, zero fallbacks.**
  - Dev (diagnostic, same run): F1 0.762 (8/4/1), kind 0.625 with 1 suggestion mislabelled `decision`, 1 invented owner + 1 invented date on false-positive items, evidence 7/7 and 11/11. Known model behaviours, not hidden: duplicate cross-type emission (same action as task + commitment) and kind variance across runs (an earlier dev-only run scored F1 0.947 with different kind errors); the unseen split was stable at 0.889 across two runs.
- **Browser (live stack, alternate ports):** pasted a 4-line transcript in the real UI → 5 proposals with exact quotes/speakers and kind badges (incl. a `Suggestion — not yet decided` card with “Needs clarification: owner, date”) → approved the milestone move → project status shows `2026-11-22`. Screenshots: `docs/screenshots/phase3-paste-evidence.png`, `docs/screenshots/phase3-approved.png`.
- **Tests (targeted, sequential on this 2-core box):** server meetings/llm/http/db batch 70 passed + 1 skipped (local-Postgres agenda test — no local Supabase reachable here; Postgres code paths are typechecked/lint-clean but **not DB-executed**, see Limitations); shared evidence/api suites pass; web approvals/mock/captions batch 15 passed; new e2e `e2e/meeting-evidence.spec.ts` 2 passed (3.2m: keyed replay + independent meeting over HTTP, paste→proposals→reject-all in the real drawer). `turbo typecheck --force` 3/3; eslint clean on every touched file.
- **Original demo preserved:** untouched `pipeline.test.ts`/`map.test.ts` still assert the exact four Acme changes; `acmeSyncExpected` unchanged.

## Deviations / limitations

- Postgres execution of the new migration/repo paths is **unverified** (no local Supabase in this session); the in-memory repo, HTTP concurrent test, and typecheck/lint cover the contract, and the SQL uses the established transactional patterns. Run `pnpm db:reset` + the Postgres suites when a local DB is available before relying on it.
- Cross-type duplicates (one action emitted as both task and commitment) are not deduped across item types — visible live; a follow-up could collapse them when account/owner/date align.
- Kind labelling relies on the model; the dev split shows both `commitment`-for-tasks (pre-prompt-fix) and one suggestion→decision miss. Suggestions are still never *applied* without human approval.
- Date grounding accepts a stated month/day without a year ("22 November") as supporting that month/day; the year is then the model's ISO year. Full dates in quotes are matched exactly.
- A keyed submission whose winner dies *before* its atomic commit simply leaves no meeting; the retry then processes fresh. Partial-commit duplicates are impossible by construction in Postgres; the in-memory store mirrors this synchronously (not durable, as before).

## Files changed outside the brief's "Owns"

Lead-approved in `PHASE_3_DELIVERY.md`: `packages/shared/src/api/index.ts` (contract), `apps/server/src/db/{repo,postgres}.ts` (persistence), `apps/server/src/http/routes.ts` (meeting/approval routes), `apps/server/src/llm/meta.ts` (extraction prompt), additive migration. Adjacent necessities: `apps/web/src/api/mock.ts` (offline parity), `apps/web/src/ui/panels.css` (evidence styles), this report + one `START_HERE.md` checkpoint line. No Ask/eval files touched; the recall job's concurrent commits (`e0634f6`, `d2996c7`) were preserved and not staged here.

## How to verify

```bash
pnpm install
pnpm dev   # web http://localhost:5173 (Approvals tab: paste a transcript), server :2567
# Live-model paste flow: run the web with VITE_API=http against a server whose
# LLM_* env is set (this machine's .env.local already configures Ember 1.1);
# offline, the mock extractor handles plain speaker lines.
pnpm --filter @office/server exec vitest run src/meetings/ src/http/meetings-phase3.test.ts src/http/routes.test.ts
pnpm --filter @office/web exec vitest run src/ui/ApprovalsPanel-phase3.test.tsx src/ui/ApprovalsPanel.test.tsx
pnpm test:e2e -- e2e/meeting-evidence.spec.ts
# Live evaluation (bounded provider calls, journalled before dispatch):
pnpm --filter @office/server exec tsx src/meetings/live-eval.ts --split=unseen
```

## Open questions / requests

- G3 review decision; whether the dev-split kind/duplication variance warrants a follow-up package before any release claim.
- Postgres verification of the migration (above) at the next DB-available checkpoint.
- No Phase 4, deployment, audio/STT, or new dependencies started.

**Next:** stop at V2-G3 for owner review.

## Follow-up addendum — lead review at `3e120e2` (action support, cross-type duplicates, real Postgres)

The lead review (`docs/reports/v2/PHASE_3-3e120e2-review.md`, lead-owned, not edited here) found one material gap plus two open items. Fixed in `2f56535`; still stopped at G3.

### Action support (the refund probe)

The probe — transcript “Maya: Review the invoice totals.”, task “Refund the customer in full” with that exact quote — produced an approvable proposal because extraction validated the *quote* but never the *action*. Now:

- Shared, general support check (`actionIsSupported` / `actionSupportCoverage` in `packages/shared/src/api/index.ts`): stemmed content-token coverage of the proposed action text against its evidence quotes must reach 0.5. No keyword blocklists; paraphrases that reuse the quote's content words pass (verified: “Notify Acme of the new date” from “I'll notify Acme Corp of the new date today.”), unrelated actions fail however exact the quote.
- Extraction (`pipeline.ts`): tasks, commitments, milestone names and **decisions** failing support are reported, retried once, then dropped — false decisions included. The probe now yields zero proposals; a false decision beside a supported task drops only the decision.
- Approval (`approvalBlockers`, shared by UI/mock/both repos): evidence-carrying proposals whose action (title/text/milestone) falls below support, or whose applied date is not stated in the quotes, are blocked with named reasons. Legacy no-evidence proposals (the Acme fixture) are exempt by design and unchanged.

### Cross-type duplicate task + commitment

One action emitted as both a task and a commitment (seen in live results and the browser run) now collapses in `mapExtractionToChanges`: on high content-token overlap the survivor is the commitment only when its evidence states a commitment to the named account (commitment language, or the account named in the quote); otherwise the task survives. The loser's evidence merges into the survivor. Distinct actions are untouched (tested all three shapes).

### Real Postgres verification (cloud sandbox, isolated)

Docker Cloud sandbox `sbx_001m8gx71gkcpwdnhzr24mn3ezg` via `sbx --cloud exec`, separate directory `phase3-verify-2f56535` (removed after), code at `2f56535` transferred from a source archive (no `.env` copied; DB credentials assembled in-process only, never printed):

- Isolated database `phase3_verify_db` created in the existing sandbox-local Supabase instance (template clone was refused because the demo `postgres` DB has live sessions — left untouched; plain DB + minimal `auth.users` stub instead, dropped afterwards along with the directory; demo containers verified healthy after cleanup).
- All 13 migrations applied in order, including `20261212000000_phase3_meeting_evidence.sql` (the `auth.uid` stub line errored harmlessly in the setup log — the app's RLS uses `public.request_user_id()`, not `auth.uid()`).
- Verification script (12 assertions, **ALL_PASS**): concurrent `saveMeetingWithChanges` with the same key → exactly one `created`, same meeting returned to both, DB holds exactly the winner's proposal ids; sequential replay returns the originals unchanged; evidence/kind/unresolved round-trip through jsonb; meeting indexing job queued in the same transaction; conflicting approval blocked with `ApprovalBlockedError` and no mutation; after rejecting one side, approval applies and audit rows show exactly one reject + one approve.

### Checks this round (focused, sequential)

Shared evidence/api 36 passed; server meetings + HTTP phase3/routes 54 passed; web approvals/mock batch 15 passed (earlier in this follow-up); `turbo typecheck --force` 3/3; eslint clean on touched files. No provider calls, no new services, no Bedrock, no Phase 4. The earlier live-eval numbers above stand as the Phase-3 evaluation evidence (benchmark not expanded or rerun).

**Next:** stop at V2-G3 for review (lead owns the separate review file).

### Lead review, 13 December 2026

Reviewed 2f56535 and c141b4c. The unrelated invoice-to-refund proposal was withheld. The implementation report records 12 isolated PostgreSQL checks, including concurrent keyed replay. This review did not repeat the database run.

A separate injected extractor could turn "Do not refund the customer in full" and "Should we refund the customer in full?" into decisions. Added a shared check for explicit English prohibitions and tentative language, including nearby transcript text at extraction when the quote is clipped. Replayed five scenarios. Unrelated, prohibited and questioning sources yielded no decisions, the direct instruction survived and the tentative suggestion retained its label. These rules can still miss indirect language or withhold legitimate actions in complex sentences.

54 server meeting and route checks and 12 shared evidence checks passed. Server and shared type checks and changed-file lint were clean. No new live, browser or full-workspace run. The earlier F1 is pre-fix evidence only. The reviewed workflow is ready for owner evaluation. Formal G3 remains open. Phase 4 has not started.
