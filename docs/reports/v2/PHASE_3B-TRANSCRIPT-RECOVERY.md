# V2-3B.2 — long meeting recovery in the browser (transcript recovery)

Work package / gate: V2-3B.2 (`docs/v2/PHASE_3B_TRANSCRIPT_RECOVERY.md`), parent V2-3B (Phase 3B live meetings; G3/G4 unchanged and not claimed). Prerequisite `dea8802`. Stopping for lead review. **No 3B.3 or Phase 5 started; no hosted LiveKit, provider evaluation, keys, new services/machines/dependencies, shared-contract, migration or deployment changes.**

Status: passed for the scoped browser slice below.

## Done

- **Bounded-prefix finals mirror (`apps/web/src/calls/captions/store.ts`).** The local finals list no longer keeps the newest 500 finals (`slice(-500)` silently dropped the earliest speech at line 501). It now matches the active server session bounds (V2-3B.2 `sessionTranscript.ts`): at most `FINALS_MAX = 1000` segments and `FINALS_MAX_CHARS = 100_000` assembled `Name: text` characters. A final that would exceed either bound is refused whole (never partially stored), kept lines are never evicted, and refusals are counted in `finalsOmitted` (reset by `clearCaptions()`). The short scrolling caption view is unchanged and independent (`CAPTIONS_MAX = 50`, newest only).
- **Omission is visible where the copy is used.** The transcript panel shows a warning (`captions-omitted-warning`) as soon as finals are omitted, stating the kept prefix and that a recovered copy may miss later speech and is not the whole meeting. The omitted count is captured in the recovery binding at request time on all three end paths (transcript-panel End, call-bar End, last-person-out), parked on the recovery entry (`recovery.ts`, `omittedFinals`, merged by max on repeat failures), and shown on the recovered-meetings card (`recovery-omitted-warning`) even after captions clear.
- **The ambiguous 409 no longer proves expiry.** `LIVE_SESSION_RECOVERY_NOTICE` now reads neutrally: the meeting "was not saved by the server", its session "may be unavailable or its capture may have been incomplete — the server's reply does not say which", and the preserved copy should be submitted explicitly only if the reviewer is satisfied. Recognition still accepts the server's current wording (`SERVER_LIVE_SESSION_RECOVERY_NOTICE`, kept for matching only) and the `live_session_expired` code. Recoveries remain bound to their originating workspace/user/room/call, in memory only, never auto-submitted, never filed into another room's paste box (Phase 4A.3 semantics preserved).
- **Oversized serialized UTF-8 live ends use the server-authoritative path (`captions/endMeeting.ts`).** `endMeeting` measures the serialized meeting payload in UTF-8 bytes (`MEETING_JSON_MAX_BYTES = 100 * 1024`, the `express.json()` default in `server.ts`; `utf8ByteLength`/`serializedMeetingBytes`). When the payload exceeds it **and** the session key is a `live:` key, it posts the existing session-only sentinel instead of a copy the body bound would refuse before the server could supplant it, retaining the original local copy separately (`recoveryTranscript`). On a subsequent recoverable 409 — or a no-speech answer to the sentinel from an unknown/empty session, where this browser did capture speech — that original copy (never the sentinel) is returned for explicit review. Success (server supplanted its finals) and a genuine zero-finals empty meeting stay accurate (meeting result / no-speech notice, no recovery card). Legacy unprefixed keys, absent keys and pasted text post in full exactly as before; a live key is safe for the sentinel because the server never saves it as a transcript.
- **Last-person-out failures preserve their text.** `cancelCall` captures the omitted count before clearing captions and now parks the assembled segments under the origin binding not only on the recoverable 409 result but also when the post throws outright (captions are already cleared on that path, so the throw previously lost the text). Explicit-end generic failures keep their existing behaviour (error shown, captions intact, retry with the same live key remains the idempotent path); those texts are preserved in place rather than parked as a keyless copy that could duplicate a meeting the server may have saved before a lost response.

## Evidence

All heavy work, tests and browsers ran in Docker Cloud `sbx_001m8gx71gkcpwdnhzr24mn3ezg` only, in a separate workdir (`Commonplace-transcript-recovery`) transferred by `git archive` of `dea8802` (people assets excluded from the tar; installed dependencies for the unchanged lockfile were reused from the preinstalled sandbox tree) plus scoped file syncs of this change. The shared demo on 5173/2567 was never touched; the browser proof used the Playwright stack on 5190/2590. No provider, Bedrock or LiveKit spend; no local builds/tests/browser. Unrelated pre-existing untracked files local to the laptop were left untouched.

- **Tests-first:** the new/updated test files were synced to the untouched base first and failed (7 files, 16 failed / 139 passed), then passed with the implementation.
- **Focused suites:** the seven touched test files — **155 passed**. Full web calls suite `pnpm --filter @office/web exec vitest run src/calls` — **212 passed / 15 files, exit 0**, including: 520-final prefix retention past 501 with first/last speakers and the independent 50-line live list; segment-bound prefix (1000 kept, omitted counted, prefix immutable); character-bound prefix (≤100000, no partial lines) and a multibyte character-bound case; clear resetting the bounds; neutral-notice recognition of the server's current 409 wording; UTF-8 byte counting and the oversized-multibyte live cases (sentinel posted on success, original retained on 409 and on sentinel no-speech, full post for legacy/absent keys and for paste); omitted-count capture/parking and card warning; panel warning carrying the count into the parked recovery; and the last-out outright-failure park under its origin room.
- **Typecheck / lint / build:** `pnpm typecheck` 3/3 exit 0; ESLint clean (exit 0) on every touched file; `pnpm --filter @office/web build` exit 0 (pre-existing chunk-size warning only).
- **Browser (visible recovery, synthetic captions):** sandbox-only Playwright spec (not committed — outside ownership; artifact + screenshots under `docs/benchmarks/v2/phase3b-transcript-recovery/`). Real stack (in-memory server + Vite dev on 5190/2590), mock room with stubbed token route, transcription double, and `POST /meetings` intercepted with the server's current ambiguous 409 — **1 passed (2.8m)**. The first three finals (including the multibyte opener `café opening 😀 line 0`) travelled recognizer double → office-room socket → server broadcast → store; the remaining 518 finals (Maya lines 3–519 ending `café closing line 519`, then Arjun's multibyte last line, 521 total) were pushed through the captions store's broadcast entry — the exact entry `bindCaptionRoom` feeds. Explicit End in Acme parked the card; after walking out, the idle card showed origin Acme room, the neutral notice, 521 lines (12,930 chars / 12,935 UTF-8 bytes), first speaker Maya and last speaker Arjun. In the Project room the card still showed Acme/521 with its paste box empty, while flooding that call's store with 1,004 finals produced the visible omitted warning (4 later finals not kept) with the live list still showing the latest probes. Screenshots inspected: `idle-recovery.png` (card + neutral wording + multibyte first line readable) and `project-warning.png` (Project panel, live overflow probes, warning at the panel foot). One earlier attempt at a 1440×900 viewport timed out part-way through a 520-caption socket flood under software rendering (~160 lines in 15 minutes) and was replaced by the hybrid method above at the proven 640×360 viewport; bulk socket transport remains covered by the unit and live-meeting specs.

## Deviations / limits

- **Oversized handling scope.** Only `live:`-keyed ends switch to the sentinel. Legacy/absent-key and pasted oversized submissions still post in full and can still be refused by the body bound, exactly as before (brief: do not alter normal pasted submissions; a sentinel under an unknown legacy key could be saved as a transcript, so it is not safe there).
- **The 100kb bound is mirrored, not shared.** `MEETING_JSON_MAX_BYTES` mirrors `express.json()`'s default in `apps/server/src/server.ts`. If the server's body limit changes, this constant must change with it — no shared contract change was in scope.
- **Generic explicit-end failures** (network, 413 on a legacy/paste post) show the error and keep captions in place for an idempotent retry; they do not park a keyless recovery (duplicate-meeting risk if the server saved before a lost response). The last-out path parks on outright failure because its captions are already cleared.
- **Recovery save remains keyless** under the origin room (Phase 4A.3 semantics): for the ambiguous 409 the server guarantees nothing was saved, but a reviewer who saves a copy of a meeting that was in fact saved by another participant's successful end would create a duplicate. The neutral wording and the explicit-review step carry that caution; no auto-submit occurs.
- **Browser simulation boundaries.** Only the first three finals travelled the real recognizer-double → office-room socket → server broadcast path; the bulk lines and the second speaker's final were pushed through the captions store's broadcast entry (`bindCaptionRoom`'s exact entry point), not over a second socket — a full 520-caption socket flood timed out under software rendering (see Evidence). No real LiveKit media, browser speech recognition, hosted service or provider calls.
- Text remains in memory only (no web storage); counts in artifacts/screenshots are synthetic-caption content only.

## Files changed outside "Owns"

None. Owned scope only: `apps/web/src/calls/**` (implementation and adjacent tests), `docs/benchmarks/v2/phase3b-transcript-recovery/**` (browser artifact + screenshots), and this report. No shared contract, migration, dependency or service change; server code untouched.

## Requests

Unchanged from the shared-transcript report: stable segment/session identity on the wire, session-close notification, a distinct incomplete-transcript error code server-side, and durable/governed transcript persistence remain lead/owner decisions. None were needed for this slice; the neutral client wording makes the current ambiguous 409 safe to present without misleading.

## How to verify

In a Docker Cloud sandbox checkout at this commit (`pnpm install --frozen-lockfile`):

```bash
pnpm --filter @office/web exec vitest run src/calls
pnpm typecheck
pnpm --filter @office/web exec eslint src/calls   # or the package lint
pnpm --filter @office/web build
```

Browser artifact: `docs/benchmarks/v2/phase3b-transcript-recovery/browser-result.json` (+ screenshots).

## Open questions

None blocking. Whether the server should eventually answer a distinct incomplete-capture code (so recovery wording can say which of the two cases occurred) stays with the lead.

Next: stop for lead review. No 3B.3, Phase 5, merge or deployment started.
