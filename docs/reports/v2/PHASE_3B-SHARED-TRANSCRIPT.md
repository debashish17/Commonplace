# V2-3B.2 — shared transcript for a live meeting

**Work package / gate:** V2-3B.2 (`docs/v2/PHASE_3B_SHARED_TRANSCRIPT.md`), parent V2-3B (Phase 3B live meetings; G3/G4 unchanged and not claimed). Prerequisite `25ff6f9`; implementation commit `063a387`. **Stopping for lead review. No 3B.3 or Phase 5 started; no hosted LiveKit, provider evaluation, keys, shared-contract, migration or service changes.**

**Status:** passed for the scoped first delivery below; the consolidated contract/persistence proposal under Requests is not implemented (by design).

## Done

- **Session-scoped ordered transcript (`apps/server/src/calls/sessionTranscript.ts`, new).** Callable-zone finals now live in a bounded `SessionTranscriptStore` keyed by workspace + zone + server-issued logical session id, replacing the callable-zone-only buffer on the meeting path. Each stored final retains the authenticated server `userId` and display `name` from the room player record, a per-session monotonic `serverSeq` in receipt order, the server receipt timestamp, and the client ts verbatim (never used for order). Interims are never stored; repeats are never deduplicated (no IDs inferred from equal text/timestamps). Assembled format is unchanged (`Name: text` lines), so fixture extraction and the saved-meeting shape are byte-compatible.
- **Lifecycle (`calls/session.ts`, additive store option; legacy callback path untouched).** The registry begins a store transcript at mint, freezes it immutably at rotation (drained snapshot), and releases it on successful close, TTL expiry or per-zone eviction; successor minting/room reuse never discards or mutates another session's kept segments. Non-store registrations (existing stubs/tests) keep prior behaviour exactly.
- **Caption routing (`calls/transcript.ts`, `room/office.room.ts` caption portion).** Finals route by zone kind: callable → active session's store (fenced out entirely when no session is active: still broadcast live, stored nowhere); non-call → legacy per-zone buffer, unchanged. Speaker identity comes from the server player record, stable across a speaker's socket/session change; the connection-id fallback only fires for bare test stubs whose players carry no `userId` (real room players always do).
- **Overflow is explicit, never silent 500-line truncation.** Bounds: 1000 segments and 100 000 assembled chars per session (char bound matches the express JSON body ceiling so recovered paste fits the existing HTTP path; segment bound is 2× the old cap). A final that would exceed either is refused and marks the session permanently `incomplete`; kept lines are never evicted. `POST /meetings` (`http/routes.ts` call-session portion) rejects an incomplete known session with the **existing** recoverable 409 `live_session_expired` (code matched by the current web recovery, which preserves the ending participant's text for explicit review): no meeting, no inference, and the session is **not** closed — kept lines stay held under their own session until expiry/eviction/room dispose and can never attach to a successor. Fixture posts, keyless pastes and ordinary keyed submissions are untouched; committed-key replay still returns first.
- **Guarantees scoped to what the server can know.** The locked `CaptionSend` payload carries only text/final/client-ts — no session id, track or stable segment id — so fencing is by the zone's active session at receipt. Consequences, stated plainly: a delayed/duplicated caption delivery cannot be recognised as a replay (a redelivered final would store twice as a genuine repeat); speech from a participant still holding a just-closed session is indistinguishable from successor-session speech once a successor is minted (it is fenced only while no successor is active); and remaining clients are not notified on mid-room close. No durable or exactly-once claim is made anywhere.

## Evidence (all heavy work in Docker Cloud `sbx_001m8gx71gkcpwdnhzr24mn3ezg`, own directory, removed after; demo on 5173/2567 untouched and Supabase containers verified healthy after cleanup)

- **Focused suites (first run): 83/83** — `sessionTranscript` 9, `session` 11, `transcript` 9 (incl. the new real-room test), `calls` 9, `tokens` 15, `meetings-shared-transcript` 4, `meetings-live-recovery` 8, `meetings-phase3` 18.
  - *Real-room test:* two dev-authenticated speakers teleported into `acme_room` over the real `OfficeRoom`; interleaved finals plus a genuine repeat; Maya disconnects and rejoins as a fresh join (new connection/session, same authenticated user, Arjun never leaves); the same logical session is still active afterwards and its transcript holds all five finals in order, correct userIds across the socket change, monotonic serverSeq/timestamps, interim absent, legacy zone buffer empty.
  - *HTTP tests:* end-by-the-other-participant saves the complete ordered transcript (checked via `GET /meetings/:id`); wrong-zone key saves nothing and leaves kept lines intact; overflow → 409 with zero inference and zero meetings, kept lines retained and repeatable, successor after room reuse saves only its own words while the drained incomplete session still rejects, then TTL expiry releases it; fixture post saves exactly `FIXTURE_TRANSCRIPTS["acme-sync"]` and a keyless paste saves its own text with a concurrently buffered live session untouched.
- **Isolated Postgres** (disposable `phase4_recovery_3b2`, 13 migrations + seed, dropped after): focused run of `meetings-shared-transcript` + `meetings-live-recovery` + `meetings-phase3` + `scripted-meeting` + `postgres.test` = **46 passed / 1 skipped**. Note those HTTP suites build in-memory deps (`loadEnv({})`), so Postgres persistence of the shared-transcript save was additionally proven by a sandbox-only script (`docs/benchmarks/v2/phase3b-shared-transcript/verify-postgres.mts`, PostgresRepo deps, stub LLM, no provider): end-by-other → 201, saved transcript exactly `"Maya: deadline moves to 22 Nov\nArjun: confirmed"`, extraction saw the same, overflow → 409 `live_session_expired`, kept line retained, meetings 0→1, inference calls 1 (artifact `postgres-verify.json`); direct SQL afterwards showed exactly 1 meeting row with that transcript and **0** rows containing the overflow marker.
- **Typecheck** `pnpm typecheck` 3/3; **lint** clean on every touched file; **server build** passes. **Shared suite** 173/173 (unchanged).
- **Full server suite vs disposable DB:** 636 passed / 1 failed / 15 skipped (91/93 files). The failures are the pre-existing plain-isolated-DB auth-FK artifacts in untouched files (`integration.test.ts` JWKS test `profiles_id_fkey`; `seed.test.ts` setup `profiles` FK) — same class/baseline as the Dec live-recovery report (the previously failing approve-ordering test now passes). Not re-run against the prerequisite commit; no touched file is involved.
- **Real vs simulated:** real `OfficeRoom`/Colyseus test transport, real caption handler, registry, store, HTTP routes and Postgres repo; synthetic `caption_send` text with dev auth and a stub LLM. No real LiveKit media, browser speech recognition, hosted service or provider calls; the prior two-browser probe was not rerun (web untouched).

## Deviations / limits

- The legacy `TranscriptBuffer` 500-line cap remains for **non-call** zones only (brief: keep non-call behaviour intact); its cap test assertion is unchanged and re-labelled. Callable/session path has no silent truncation.
- Overflow reuses the existing 409 code/message (`live_session_expired` … "session expired or is no longer available"): the code is what current web recovery matches, but the wording is imprecise for overflow — a distinct code is part of the proposal below.
- An incomplete session cannot be closed by a successful save, so an *active* incomplete session's kept lines are held until the zone empties (rotation → drain TTL/eviction) or the room disposes; there is no user retrieval path for server-kept lines (ending participant recovers only their own local text, which the untouched web store still caps at its last 500 finals — web mirror update is part of the proposal). A sentinel end (zero local finals) against an incomplete session recovers with empty text client-side. Nothing is misrepresented as complete in any of these paths.
- Store is in-memory in the one office process: restart forgets unsaved sessions/finals (existing 409 recovery then applies); committed meetings still replay by key.

## Files changed outside "Owns"

None. Owned scope only: `apps/server/src/calls/{sessionTranscript,sessionTranscript.test,session,session.test,transcript,transcript.test}.ts`, caption/call-session portions of `apps/server/src/room/office.room.ts` and `apps/server/src/http/routes.ts`, new adjacent test `apps/server/src/http/meetings-shared-transcript.test.ts`, `docs/benchmarks/v2/phase3b-shared-transcript/{postgres-verify.json,verify-postgres.mts}`, this report. No shared contract, migration, dependency or service change (the earlier full-archive transfer excluded web public assets/screenshots/blender tree; the committed tree is complete — verify with `git status`).

## Requests — ONE consolidated contract + persistence proposal (lead/owner approval required before implementation)

1. **Shared contract (`packages/shared/src/net`, `api`):** add `sessionId`, `trackId`, stable `segmentId` (one utterance; interims share the final's id) and per-(session,track) `clientSeq` to `CaptionSend`/`Caption`; add a server→client `call_session {zoneId, sessionId, state}` message and a named `sessionId` on `CallTokenResponse` (replacing JWT-metadata parsing) so clients stop/rotate capture at close; allow a live end to submit `{sessionId}` only (retiring the sentinel), with a distinct 409 `live_transcript_incomplete` carrying counts only (kept/overflow segments, no text). Fields land optional-first for compatibility.
2. **Persistence (one migration):** `meeting_transcript_segments(workspace_id, session_id, user_id, display_name, track_id, segment_id, client_seq, server_seq, client_ts, server_ts, text)` with unique `(workspace_id, session_id, track_id, segment_id)` and `(workspace_id, session_id, server_seq)`; finals are inserted idempotently (duplicate segment = acknowledged no-op → exactly-once per segment) and survive restart. Delayed packets are accepted by **sessionId** during a bounded drain window after close, rejected once finalised; replay of a committed session save returns the original meeting. Visibility: RLS by workspace plus the meeting-access check (project link alone never grants transcript access); deletion cascades with the meeting/workspace retention rule.
3. **Client alignment (same package):** fence caption sends to the announced session, stop recognition on `closed`, and raise the web finals mirror (`FINALS_MAX`) to the server bound so recovery text is not client-truncated.

This unlocks datable fencing, replay/redelivery safety, restart safety and governed deletion — none of which the current payload can express.

## How to verify

In a Docker Cloud sandbox checkout at `063a387` (archive transfer + `pnpm install --frozen-lockfile`):

```bash
pnpm --filter @office/server exec vitest run src/calls/sessionTranscript.test.ts src/calls/session.test.ts src/calls/transcript.test.ts src/calls/calls.test.ts src/calls/tokens.test.ts src/http/meetings-shared-transcript.test.ts src/http/meetings-live-recovery.test.ts src/http/meetings-phase3.test.ts
pnpm typecheck
# Optional Postgres proof: create a disposable migrated DB, set
# VERIFY_DATABASE_URL, and follow the header of
# docs/benchmarks/v2/phase3b-shared-transcript/verify-postgres.mts.
```

## Open questions

- Lead decision on the consolidated proposal above (contract shapes, drain window, retention/deletion rule, distinct incomplete error code) before any 3B.3 handoff work.
- Whether an active incomplete session should also get a TTL (today: held until zone-empty rotation/dispose).

**Next:** stop for lead review. No 3B.3, Phase 4/5, merge or deployment started.
