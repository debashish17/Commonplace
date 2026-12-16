# V2-3B.1 — camera visibility for larger meetings (PHASE_3B_CAMERA_VISIBILITY)

Work package / gate: V2-3B.1 camera-visibility slice (`docs/v2/PHASE_3B_CAMERA_VISIBILITY.md`),
parent V2-3B. Prerequisite commit: `22e5726` (media-controls review accepted;
code `41240db` + follow-ups `9d10204`, `50b56ed`, `5017e8d`, harness fixes
`a73b358`, `b73c7c3`; evidence/report in the commit containing this file).
Coder model: Ember only. Stopping for lead review; **no 3B.2, no Phase 5, no
merge, no hosted LiveKit, no provider evaluation, no keys, no new
services/dependencies/shared contracts**.

Status: **passed for this scoped slice** — the unbounded behaviour was
reproduced first (19 remote cameras → 19 tiles), then bounded at the
adapter with before/after proof on the same controlled workload. Hosted
LiveKit media remains unverified (excluded by the brief) and is not claimed.

## Done

- **Baseline measured first.** On the parent commit the benchmark harness
  (below) recorded a 20-person call with 19 remote cameras delivering and
  tiling all 19 (`before-result.json`, `screenshots/before-19-tiles.png`).
  The bound therefore reproduces a real excess, per the brief's condition.
- **Bounded visible set: four remote cameras** (`VISIBLE_REMOTE_CAMERA_LIMIT`
  in the new pure policy module `apps/web/src/calls/cameraVisibility.ts`).
  The store owns the current page over the camera-on peers in join order
  (`cameraPage`, `browseCameras(±1)` with wrap-around, clamped whenever
  peers leave or cameras turn off) and syncs the window to the active room;
  the page resets with every call — no cross-room state.
- **Enforced at the LiveKit adapter, beyond DOM visibility.**
  `LiveCallRoom.refresh` now applies the bound to every remote
  camera-source publication on every refresh via
  `RemoteTrackPublication.setSubscribed(...)`, sending each change once
  (including the first application, so auto-subscribed excess cameras are
  actively unsubscribed; an already-delivered visible camera gets no
  redundant re-subscribe). Before the store's first sync the adapter
  defaults to the first four camera-on peers, so a large call is never
  unbounded even transiently. A new `TrackPublished` listener re-applies
  the bound to cameras published late. Only camera-source remote
  publications are ever touched.
- **Hidden ≠ off.** Snapshots carry `cameraOn` (a live, unmuted camera
  publication exists) separately from the delivered `camera`. Hidden =
  `cameraOn && camera === null`; off = `!cameraOn` (absent or muted
  publication). The panel lists everyone not shown as video in an
  "Other participants" roster with name, muted marker, and
  `camera hidden` / `camera off`, and pages the delivered set with
  Previous/Next plus a `Cameras X–Y of N` status — everyone stays
  discoverable, including camera-off peers (previously invisible).
- **Pause on collapse / page-hidden, restore on return.** The store syncs
  `paused = collapsed || pageHidden` to the adapter: collapsed is driven
  by the existing panel state, page-hidden by a real `visibilitychange`
  listener registered with the call watcher. While paused, zero remote
  cameras are subscribed; expanding or returning re-subscribes exactly
  the same page window. The collapsed tab reads `· cameras paused`.
- **Preserved behaviour.** Audio (no microphone publication is ever
  unsubscribed), screen share including the wall display (the `screen`
  snapshot path is untouched and screen publications are never bounded;
  the local camera is likewise outside the remote limit), transcription
  consent/fencing, join cancellation, and all local controls. Peers
  joining/leaving slide the window (adapter default and store-clamped
  page agree); every exit path (leave, room switch, drop, cancel, reset)
  forgets the visibility sync and the adapters clear their per-room
  subscription state on disconnect.
- **Adapter decision surface.** `CallRoom.setCameraVisibility(...)` +
  `cameraVisibilityState()` (visible/hidden/off + per-peer decisions) on
  both adapters; `MockRoom` mirrors the live decisions and logs each
  subscription change (`cameraSubscriptionLog`) for browser proof.
  `__callsDebug` gains `cameraVisibility()`, `setPageHidden()`, and
  `cameraPage`/`pageHidden`/`camerasPaused` in `state()` (additive).

## Evidence (all heavy work in Docker Cloud `sbx_001m8gx71gkcpwdnhzr24mn3ezg` only)

Baseline: fresh `git archive 22e5726` checkout in the sandbox
(`Commonplace-camera-vis/`, removed after) + harness copied in +
`pnpm install --frozen-lockfile`; isolated ports 3841/5821; shared demo on
2567 health-checked before/after (`calls:"off"`) and never touched.

After: fresh `git archive 41240db` checkout (`Commonplace-camera-vis-after/`,
removed after) + the three follow-up file copies recorded below (`9d10204`,
`50b56ed`, `5017e8d`, `a73b358`, `b73c7c3` — only `liveRoom.ts`,
`liveRoom.test.ts` and the harness changed after the archive point).

- **Unit (controlled publications):** new
  `cameraVisibility.test.ts` (3: window/page-count/clamp/wrap);
  `liveRoom.test.ts` gains 9 visibility tests — 19 cameras bound to the
  first four `setSubscribed` decisions with hidden≠off snapshots; paging
  re-subscribes exactly the new window once each; pause unsubscribes all
  and restore brings back only the window; a hidden peer's screen share
  and microphone publications are never called; muted/absent = off;
  leave slides the default window; late-published camera bounded;
  setter-less publication still bounded in snapshots; disconnect clears
  state and ignores later syncs. `store.test.tsx` gains 5 — four-of-six
  delivery with hidden/off distinction, browse wrap + clamp on leave,
  collapse pause/restore of the same page, real `visibilitychange`
  pause/restore, join/leave sliding with no paging carryover across
  rooms. `CallPanel.test.tsx` gains 3 — four tiles + pager + roster
  states, collapse pause via the debug decision surface, local
  camera/screen not counted against the limit.
  Final: `vitest run src/calls/` — **15 files, 190 tests passed** (prior
  slice 170) at `50b56ed`; after the type-only `5017e8d` the touched
  `liveRoom.test.ts` re-ran **16/16 passed**.
- **Typecheck / lint / build:** `@office/web typecheck` exit 0; eslint
  `--max-warnings 0` on the ten touched TS files exit 0; `@office/web
  build` exit 0 (chunk-size warning only, pre-existing shape).
- **Browser (real Chromium, real server token path, MockRoom media):**
  `docs/benchmarks/v2/phase3b-camera-visibility/camera-visibility.mjs` →
  `result.json` classification **`camera-visibility-pass`, 10/10 checks**:
  bounded to four of 19 with status `Cameras 1–4 of 19`; roster lists all
  15 hidden peers; pager reaches `5–8`, `17–19`, and wraps both ways;
  local camera + a peer screen share work while exactly four remote
  cameras deliver; collapse pauses (0 subscribed) and expand restores the
  same page; page-hidden pauses and return restores (method recorded in
  the result: `visibilitychange-dispatch` — see limits); `Peer19` with
  camera off is listed `camera off`, distinct from hidden; a peer leaving
  slides `Peer05` into view and a joining peer stays hidden beyond the
  set; the mute toggle still works with transcription untouched; Leave
  ends idle with no visibility state, and the Acme room then starts
  cleanly at `Cameras 1–4 of 6` despite the Project room having been left
  on its last page. Screenshots: `before-19-tiles.png`, `page1.png`,
  `page2.png`, `last-page.png`, `collapsed.png` (tab reads
  `Call (20) · cameras paused`).
- **Disclosed failed attempts (not committed):** the first sandbox unit
  run at `41240db` failed 4 visibility tests (excess cameras never
  unsubscribed on first application — the change-guard treated "unseen"
  as already-unsubscribed); fixed by `9d10204`/`50b56ed`. The first
  bounded browser attempt reached the page-hidden step and errored:
  this Chromium build lacks `Emulation.setPageVisibilityOverride`
  (protocol error). The harness now falls back to a dispatched
  `visibilitychange` (`a73b358`); the second attempt then timed out
  waiting for a join prompt on re-entry (the armed mock factory auto-joins
  without one) — fixed in `b73c7c3`; the rerun above passed 10/10.

## Limits / deviations

- **Simulated subscription counts, not bandwidth/FPS.** Browser numbers
  are the MockRoom adapter's `setSubscribed` decisions plus DOM tile
  counts on debug-injected peers (per-page in-memory mock, so no second
  page shares the room). They prove the bound and its decisions, not
  media savings on a hosted room; no hosted LiveKit was contacted and no
  real bandwidth/FPS is claimed.
- **Page-hidden in the browser proof** used the dispatched
  `visibilitychange` fallback (the CDP override is unavailable in the
  sandbox Chromium build; recorded as `pageHiddenMethod` in
  `result.json`). The store path exercised is the real listener; the
  unit test drives the same listener with a stubbed `document.hidden`.
- **Pause mechanism choice:** paging/pause unsubscribe via
  `setSubscribed(false/true)` rather than `setEnabled(false)`, so the
  subscription cap is literal (≤4 subscribed camera publications, 0
  while paused) and server delivery stops because the track is
  unsubscribed. The cost is re-subscription churn when paging or
  returning to a visible tab; if the lead prefers the lighter
  `setEnabled` pause for tab-hide, that is a small adapter-local change
  to flag in review.
- **Join-order paging, no active-speaker priority:** the visible set is
  the first four camera-on peers of the current page. Active-speaker
  promotion would churn subscriptions on every utterance and is not
  attempted here.
- Excess cameras briefly deliver between auto-subscribe and the
  adapter's first refresh that unsubscribes them (inherent to
  `setSubscribed` after publication); from the first refresh on, the
  cap holds and snapshots never expose more than the window.
  **Superseded by the lead-review correction addendum below** (explicit
  selective subscription from connect removes the startup burst).

Files changed (all inside "Owns"): `apps/web/src/calls/{cameraVisibility.ts,cameraVisibility.test.ts,room.ts,liveRoom.ts,liveRoom.test.ts,mockRoom.ts,store.ts,store.test.tsx,CallPanel.tsx,CallPanel.test.tsx,calls.css}`,
`docs/benchmarks/v2/phase3b-camera-visibility/**` (harness, README,
before/after results, screenshots), this report. Files changed outside
"Owns": **none**. Pre-existing untracked files in the working tree were
left untouched and are not staged.

How to verify (sandbox checkout at this commit, dependencies installed):
`pnpm --filter @office/web exec vitest run src/calls/` (190 pass);
`pnpm --filter @office/web typecheck`; eslint on the touched calls files;
`node docs/benchmarks/v2/phase3b-camera-visibility/camera-visibility.mjs --server-port 3841 --web-port 5821`
(expect `camera-visibility-pass`, 10/10; on the parent commit expect
`camera-visibility-baseline-reproduced` with 19 tiles) and compare
`screenshots/before-19-tiles.png` with `screenshots/page1.png`.

Requests: none. Open questions: the `setSubscribed` vs `setEnabled`
pause trade-off above is the one decision to confirm at review; hosted
two-person media proof remains a separate, later decision (not this brief).

Next: lead review. Do not start 3B.2 or Phase 5.

## Lead-review correction — selective subscription from connect (addendum)

Accepted for the bounded behaviour above; one consolidated correction:
the real SDK still connected with default auto-subscribe, so joining a
full room first requested every camera and `refresh` then unsubscribed
the excess. Fixed in `e3d519f` (product + tests), stopping again for lead
review. No hosted connections, provider evaluation, keys, services,
contracts or other phases; no repeat mock browser run (per instruction —
the store/UI behaviour and MockRoom are unchanged).

### Correction (`apps/web/src/calls/liveRoom.ts` only)

- **Explicit selective subscription from connect:** `createLiveRoom` now
  connects with `{ autoSubscribe: false }`. `refresh` (wired before
  connect, re-run on store registration) then explicitly requests, via
  `setSubscribed(true)`, exactly: every remote **Microphone**,
  **ScreenShare** and **ScreenShareAudio** publication — already present
  at join and published late alike, preserving prior auto-subscribe
  delivery — plus only the visible-set remote cameras. Excess cameras
  are never requested in the first place (not even an unsubscribe when
  the SDK already undesires them; an auto-subscribed excess publication
  from an older room/fake is still actively unsubscribed).
- **Release-before-request paging:** refresh applies camera subscriptions
  in two phases — all releases (`false`) first, then all requests
  (`true`) — so the desired camera set stays ≤ the window (≤4, 0 while
  paused) at every instant while paging in either direction, including
  a late camera-on reshaping the default window.
- **`TrackUnpublished` refresh:** registered (guarded like
  `TrackPublished`); a hidden camera that disappears without any
  `TrackUnsubscribed` now reclassifies to camera-off immediately, and
  stale desired entries for vanished publications are pruned each
  refresh so they cannot resurrect a subscription on republication.

### Desired vs observed (reported distinctly)

Desired = the adapter's requests/decisions (`decisions.subscribed`,
request log). Observed = `isSubscribed` (track actually delivered; in
the real SDK it lags a request until `TrackSubscribed`). The new
controlled double starts every publication undesired/unsubscribed and
flips observed only when the test simulates delivery, so the two are
never conflated: at join, desired cameras = first four while observed =
none, until the requested four are delivered (observed then equals the
desired window; snapshots only ever expose observed tracks).

### Evidence (Docker Cloud sandbox only, as before)

Sandbox checkout = `git archive 0e3a22a` + the three correction files
from `e3d519f` (`liveRoom.ts`, `liveRoom.test.ts`, `store.test.tsx`),
`pnpm install --frozen-lockfile`, isolated from the shared demo
(2567 health-checked before/after, `calls:"off"`); sandbox directory
removed after.

- **New selective-subscription tests** (`liveRoom.test.ts`, controlled
  SDK double starting unsubscribed): join of 19 camera+mic peers
  requests exactly four cameras (excess: zero requests of either kind;
  peak desired folded from the ordered request log = 4) while every
  microphone and both screen publications are requested once; observed
  starts at 0 and equals the window only after simulated delivery
  (audio element attaches, hidden peer's screen becomes the share).
  Paging forward **and backward** releases the old window before
  requesting the new (asserted on request-log indices; peak desired
  ≤4 throughout, pause empties the set). A late-joining participant's
  mic/screen are requested but its fifth camera is not; a late
  camera-on inside the window releases the pushed-out camera first.
  Hidden-camera `TrackUnpublished` reclassifies to off with no stale
  request on republication, and a visible camera unpublishing slides
  the next camera in.
- **Connect option proven on the real factory path:** the store suite's
  controlled `livekit-client` double now records connect options; the
  cancel/retry test asserts `autoSubscribe === false` on both attempts.
- **Suites:** full `vitest run src/calls/` — **15 files, 195 passed**
  (prior 190; +5 selective + connect assertions in existing tests).
  After a one-token lint fix (`let`→`const` in a new test), the touched
  files re-ran **86/86 passed**; `@office/web typecheck` exit 0; eslint
  `--max-warnings 0` on the three touched files exit 0; `@office/web
  build` exit 0 (pre-existing chunk-size warning only). One disclosed
  lint failure during the run (`prefer-const`) was fixed before commit.
- **Limits:** the double models SDK desired/observed semantics
  faithfully at the publication seam, but no hosted room was contacted:
  real server honoring of `autoSubscribe:false` + `UpdateSubscription`,
  and TrackSubscribed arrival timing, remain unverified here by design
  (excluded by the brief). MockRoom/browser evidence from the main
  slice is unchanged and stands for store/UI behaviour.

Files changed outside "Owns": **none** (`liveRoom.ts`, `liveRoom.test.ts`,
`store.test.tsx`, this report — all inside `apps/web/src/calls/**` /
report paths).

Next: lead review of the correction. Do not start 3B.2 or Phase 5.
