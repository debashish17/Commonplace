# V2-3B.1 — recover from a stalled call (PHASE_3B_JOIN_RECOVERY)

Work package / gate: V2-3B.1 join-recovery slice (`docs/v2/PHASE_3B_JOIN_RECOVERY.md`),
parent V2-3B. Prerequisite commit: `a50c199` (branch `codex/v2-0a-baseline`).
Coder model: Ember only. Stopping for lead review; **no 3B.2, no Phase 5, no merge,
no hosted LiveKit, no provider calls, no keys, no new services/dependencies**.

Status: **passed for this scoped slice** — the visible recovery below is proven in
unit tests and in a real browser run. The hosted two-person call proof from the
earlier 3B.1 reviews remains open and was not attempted (brief excludes it).

## Done

- **Bounded joins.** The token fetch (10s) and the room connection (15s) are raced
  against explicit bounds in `apps/web/src/calls/store.ts` (`bounded()` +
  `JOIN_TOKEN_TIMEOUT_MS`/`JOIN_ROOM_TIMEOUT_MS`). A stall stops with
  `JOIN_TIMEOUT_NOTICE` ("Joining timed out … Try again to choose how to join")
  instead of stranding the user on "Joining…". Bounds are injectable for tests
  (`setJoinTimeoutsForTests`, also exposed DEV-only as
  `__callsDebug.setJoinTimeouts`); product defaults are restored by
  `resetCallsForTests`.
- **Cancel while joining (same room, no walk-out).** The joining panel now shows
  Cancel (`cancelJoin`). It fences the attempt by generation, disconnects any room
  already created, restores the pre-call status, and returns to the explicit
  microphone / listen-only prompt in the same zone with `JOIN_CANCELLED_NOTICE` —
  without suppressing the zone, so retrying needs no leave-and-return.
- **Try again.** The unavailable panel now offers Try again beside Dismiss
  (`retryJoin`): it returns to the explicit choice in the same room and fetches
  nothing until the user clicks a choice — never a silent retry. Dismiss keeps its
  existing suppress-until-re-entry semantics.
- **Pending microphone permission is cancellable.** Cancelling (or leaving, or a
  zone change) while `setMicrophoneEnabled` is pending fences the late completion:
  the stale branch now disconnects that room (stopping any track it acquired)
  instead of merely returning, so a late permission can never publish a microphone,
  send `in_meeting`, start transcription, or rejoin after exit. The same fencing
  covers late token and late room completions; a room that connects after its
  timeout is disconnected on arrival, and newer attempts are untouched.
- **Retained behaviour.** Missing-credentials / `calls_off` and other join failures
  still map to the single `CALLS_UNAVAILABLE` notice; microphone denial still joins
  listen-only with its notice; status restoration (including room-to-room
  carry-over) is unchanged in shape and now also exercised through the timeout
  path; fixture/mock paths, zone isolation and the explicit-join prompt are
  untouched. No shared contracts, server files, dependencies or services changed.

## Evidence (all heavy work in Docker Cloud `sbx_001m8gx71gkcpwdnhzr24mn3ezg` only)

Fresh `git archive a50c199` checkout in the sandbox (`Commonplace-join-recovery/`,
removed after cleanup) + `pnpm install --frozen-lockfile`; isolated ports
3831/5813 for the browser stack; shared demo on 2567/5173 verified healthy before
and after and never touched. Tests were written first: the red run failed exactly
the 9 new tests (missing `cancelJoin`/`retryJoin`/bounds) with 57 existing passing.

- **Unit (controlled adapters):** `store.test.tsx` gains 8 recovery tests — token
  stall → timeout → Try again → same-room listen-only; room-connect stall → timeout
  with the late room disconnected and the newer live retry untouched; cancel during
  a stalled token; cancel during pending microphone permission with the late track
  stopped (`track.stop` called, room disconnected, recognizer starts 0); stale
  completion after a zone change; room-to-room status restoration through a timeout
  (`in_meeting → away → in_meeting`); `calls_off` retained with retry only on an
  explicit choice (fetch counts prove no silent retry); `cancelJoin` guard outside
  joining. `CallPanel.test.tsx` gains the visible Cancel-while-joining →
  prompt-with-notice flow and Try-again-from-timeout → choices flow.
  Final: `vitest run src/calls/` — **14 files, 152 tests passed** (exit 0).
- **Typecheck / lint / build:** `@office/web typecheck` exit 0; eslint on the four
  touched source/test files (`--max-warnings 0`) exit 0; `@office/web build`
  exit 0 (chunk-size warning only, pre-existing shape).
- **Browser (real Chromium, real server token path, MockRoom media):**
  `docs/benchmarks/v2/phase3b-join-recovery/join-recovery.mjs` →
  `result.json` classification **`join-recovery-pass`, 11/11 core checks**, exit 0:
  - *Cancel scenario:* first token request stalled on a route gate; panel showed
    joining + Cancel in `project_room`; clicking Cancel returned to the prompt with
    the cancelled notice; releasing the stalled token changed nothing (still
    prompt, 1 token request); explicit Join listen-only went live listen-only
    (micOn false, transcription off).
  - *Timeout scenario:* fresh page, product 10s token bound fired with the timeout
    notice + Try again (still 1 token request, no silent retry); the late token
    changed nothing; Try again returned to the choices with no fetch; Join
    listen-only went live listen-only.
  - Screenshots (`screenshots/`): `cancel-prompt.png`,
    `cancel-prompt-after-cancel.png`, `cancel-live-listen-only.png`,
    `timeout-prompt.png`, `timeout-unavailable.png`,
    `timeout-prompt-after-try-again.png`, `timeout-live-listen-only.png`.
    Secret scan of the benchmark dir: no JWT/Bearer/key material (token responses
    are never logged; the throwaway LiveKit secret exists only in the harness
    process environment).
  - One disclosed harness attempt failed before the recorded run: a mid-join
    screenshot under software rendering outlasted the 10s bound (it captured the
    already-timed-out panel), so the Cancel click then timed out — harness-error,
    not a product failure. The harness now screenshots only stable recovery states
    and lengthens the bound to 60s via the DEV setter in the cancel scenario only;
    the timeout scenario still exercises the product default. The failed attempt's
    screenshot was discarded, not committed.

## Limits / deviations

- **Browser media is the DEV MockRoom adapter**, and the stall is a Playwright
  route gate on the first token request. The room-connect stall and the pending
  microphone permission are proven by gated controlled factories in unit tests,
  not in the browser. No hosted LiveKit room was contacted, so real LiveKit
  connect behaviour (including its internal retries) behind the 15s bound is
  unverified here; the bound, fencing and late-room disconnect are.
- **The microphone wait has no auto-timeout** (per brief: cancellable, not
  bounded). A user who neither answers nor cancels stays in joining; Cancel,
  leaving, or a zone change all fence it.
- **The token fetch is bounded by racing, not aborted.** A stalled fetch may
  complete in the background after its timeout; its result is discarded by the
  generation fence and has no side effects (no room is created from it). Real
  `fetch` callers keep their current behaviour.
- Product bounds (10s token / 15s room) are new constants chosen for this slice;
  the lead may tune them — tests inject their own bounds and do not depend on the
  defaults except the browser timeout scenario (10s).

Files changed (all inside "Owns"): `apps/web/src/calls/{store.ts,store.test.tsx,CallPanel.tsx,CallPanel.test.tsx,calls.css}`,
`docs/benchmarks/v2/phase3b-join-recovery/**` (harness, README, result, screenshots),
this report. Files changed outside "Owns": **none**. Pre-existing untracked files
in the working tree were left untouched and are not staged.

How to verify (sandbox checkout at this commit, dependencies installed):
`pnpm --filter @office/web exec vitest run src/calls/` (152 pass);
`pnpm --filter @office/web typecheck`; eslint on the touched calls files;
`node docs/benchmarks/v2/phase3b-join-recovery/join-recovery.mjs --server-port 3831 --web-port 5813`
(expect `join-recovery-pass`, 11/11) and compare `screenshots/timeout-unavailable.png`
and `screenshots/cancel-prompt-after-cancel.png`.

Requests: none. Open questions: none blocking; bound tuning is the lead's call.

Next: lead review. Do not start 3B.2 or Phase 5.

## Lead-review follow-up — pending-connect cancellation (correction to `3df733e`)

The lead accepted the visible recovery and 11 controlled browser checks, with one
product correction before signoff: `createLiveRoom` wires audio and awaits
`room.connect` before the store receives a room, so Cancel/timeout/leaving during
that wait let the old SDK connection continue until it resolved — potentially
attaching audio or interfering with the retry under the same user identity. Fixed
in this follow-up commit, same scope and constraints (sandbox tests only, no
hosted LiveKit, credentials, provider calls, services or phases; browser demo not
rerun per the lead's instruction):

- **Signal seam.** `RoomFactory` (`room.ts`) gains an optional `AbortSignal`. The
  store creates one `AbortController` per join attempt (`activeJoinController`) and
  passes its signal to the factory. `abortActiveJoin()` fires it from every exit
  that abandons a pending attempt: `cancelJoin`, `retryJoin`, `failJoin` (the
  timeout path), `cancelCall` (leaving and zone changes), test reset, and a new
  join superseding an orphaned predecessor. The controller reference is cleared
  once the room is live, where `activeRoom` disconnect owns cleanup.
- **Real factory prompt teardown** (`liveRoom.ts`): an already-aborted signal
  after the lazy SDK import throws `AbortError` before any `Room` is constructed
  (no connect after a cancelled import). During `room.connect`, an abort listener
  disconnects the wired `LiveCallRoom` immediately — `removeAllListeners`, audio
  elements removed, SDK `disconnect()` — rather than at connect resolution. The
  listener is removed when the connect settles; a connect that resolves despite
  the abort is torn down and surfaces as `AbortError`, and a connect that rejects
  for any reason gets the same cleanup before the error propagates. The store's
  existing stale-success cleanup (bounded late disconnect + generation fence) is
  preserved underneath as a backstop.
- **Focused controlled-SDK tests** (`store.test.tsx`, mocked `livekit-client`
  with gated/recording fake rooms): (1) cancel while the first SDK connect is
  gated — `disconnect` and `removeAllListeners` recorded *before* the gate is
  released, late resolution fenced (no mic enable, no status), then a listen-only
  retry under the same identity goes live on a second room that is never
  disconnected; (2) a signal cancelled before the lazy import resolves constructs
  and connects nothing, and a connect rejection cleans up (disconnect +
  removeAllListeners) before propagating; (3) a timeout aborts the pending signal
  while the factory is still gated; (4) a zone change aborts it likewise.
- **Checks (sandbox only):** focused `store.test.tsx` + `liveRoom.test.ts`
  **55 passed**; full `src/calls/` **156 passed (14 files)**; `@office/web
  typecheck` exit 0 (it caught one real bug in this follow-up —
  `controller.aborted` → `controller.signal.aborted` — fixed before commit);
  eslint on the touched calls files exit 0. The first focused run also exposed a
  test-timing flaw (a 40ms bound vs `waitFor`'s poll interval); that one test now
  uses a 500ms bound so its pre-abort assertion is meaningful. No browser rerun:
  the recorded browser proof used the MockRoom adapter, whose path is unchanged
  (the optional signal is ignored by mock factories), and all pre-existing store
  tests still pass against the new plumbing.
- Sandbox tree (`Commonplace-join-recovery/` at `3df733e` + this patch) removed
  after the runs; shared demo health re-verified (`calls:"off"`, untouched).

Files changed in this follow-up (all inside "Owns"): `apps/web/src/calls/{room.ts,liveRoom.ts,store.ts,store.test.tsx}`,
this report. Nothing outside the original brief's ownership.

Next: lead signoff review. Do not start 3B.2 or Phase 5.
