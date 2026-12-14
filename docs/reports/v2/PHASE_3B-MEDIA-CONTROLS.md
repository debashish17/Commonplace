# V2-3B.1 — camera and screen sharing across meetings (PHASE_3B_MEDIA_CONTROLS)

Work package / gate: V2-3B.1 media-controls slice (`docs/v2/PHASE_3B_MEDIA_CONTROLS.md`),
parent V2-3B. Prerequisite commit: `e57c67f` (join-recovery review accepted;
code commit `9de537d`, evidence/report in the commit containing this file).
Coder model: Ember only. Stopping for lead review; **no 3B.2, no Phase 5, no merge,
no hosted LiveKit, no provider evaluation, no keys, no new services/dependencies**.

Status: **passed for this scoped slice** — fencing, pending handling, stale-media
release and browser-stop sync are proven in unit tests and in a real browser run
against the existing mock path. Hosted LiveKit media remains unverified (excluded
by the brief) and is not claimed.

## Done

- **Both toggles fenced (`toggleCamera`/`toggleShare`, now one `runMediaToggle`
  in `apps/web/src/calls/store.ts`).** Room and generation are captured before
  the await, exactly like the retained `toggleMute` guard. A completion that
  lands after leaving, switching rooms or a drop writes nothing into the
  successor call: not the device flag, not the error notice, not the pending
  flag. This covers late consent (success), late denial (error) and the picker
  `NotAllowedError` path alike.
- **Stale media released.** When a fenced-off enable had asked for media
  (`next=true`), the abandoned room — and only that room — is told to turn the
  device back off on settle (`setCameraEnabled(false)` /
  `setScreenShareEnabled(false)`), best-effort against an already-disconnected
  room. A successor room's own pending request is never cleared by an older
  completion (tested explicitly).
- **No duplicate pending requests; visible waiting feedback.** New
  `camPending`/`sharePending` state, set synchronously before the await, is
  refused on re-entry by the store itself (second layer behind the disabled
  button). The panel disables the waiting control with `aria-busy`, labels it
  ("Turning camera on…", "Starting share…", …) and shows a
  `call-media-pending` status line ("Waiting for your screen choice… Leave
  stays available."). **Leave is never disabled** and works mid-picker.
- **Controls stay accurate when the browser stops a device.** New
  `localDevices` room event: `LiveCallRoom.refresh` now derives camera/sharing
  from the actual local publications (present, unmuted, live media track) and
  emits it on every refresh — including the mute/unpublish refreshes a
  browser-side stop produces. The store syncs `camOn`/`sharing` from it
  (generation-fenced), so the browser's own stop flips the controls back with
  no toggle promise involved. `MockRoom` emits the same event and gains
  `stopCameraFromBrowser()`/`stopShareFromBrowser()` seams.
- **Clear way to stop sharing.** While sharing, the Share button reads
  **"Stop sharing"** (highlighted, `aria-pressed`) and calls the new
  `stopSharing()` store action (no-op when not sharing, refused while a share
  request is already pending).
- **Preserved behaviour.** No automatic capture anywhere (toggles fire only
  from clicks; join still publishes nothing on its own initiative here).
  Microphone denial still joins listen-only, picker cancellation
  (`NotAllowedError` on share) still stays silent, the current room's error
  notices are unchanged ("Couldn't change the camera." / "Couldn't start the
  screen share."), and mute, transcription consent/fencing and join recovery
  are untouched — all prior tests pass unchanged.

## Evidence (all heavy work in Docker Cloud `sbx_001m8gx71gkcpwdnhzr24mn3ezg` only)

Fresh `git archive 9de537d` checkout in the sandbox
(`Commonplace-media-controls/`, removed after cleanup) +
`pnpm install --frozen-lockfile`; isolated ports 3832/5814 for the browser
stack; shared demo on 2567 verified healthy (`calls:"off"`) before and after
and never touched. Tests were written before the implementation.

- **Unit (controlled adapters):** `store.test.tsx` gains 9 media-controls
  tests — duplicate pending camera/share refused (setter called once);
  late camera consent after Leave released on the old room
  (`[true,false]` setter calls, room flag false) with clean re-entry;
  late share consent after a room switch fenced + released, successor
  untouched; late camera denial after a switch leaks no notice;
  a stale completion does not clear the successor's pending flag;
  browser-side camera/share stops sync both flags with fresh toggles working
  after; `stopSharing` stops and no-ops when idle; current-room error notices
  and pending clearing preserved; picker `NotAllowedError` stays silent.
  `CallPanel.test.tsx` gains 2 visible tests — pending camera shows
  disabled/`aria-busy`/label + waiting status with Leave enabled and working,
  late consent after Leave changes nothing; "Stop sharing" label lifecycle
  including a browser-side stop flipping it back. `liveRoom.test.ts` gains 3
  tests pinning the publication-derived `localDevices` (live on; muted/ended
  share off; absent off).
  Final: `vitest run src/calls/` — **14 files, 170 tests passed** (exit 0;
  prior slice was 156).
- **Typecheck / lint / build:** `@office/web typecheck` exit 0; eslint
  `--max-warnings 0` on the eight touched source/test files exit 0;
  `@office/web build` exit 0 (chunk-size warning only, pre-existing shape).
- **Browser (real Chromium, real server token path, MockRoom media):**
  `docs/benchmarks/v2/phase3b-media-controls/media-controls.mjs` →
  `result.json` classification **`media-controls-pass`, 12/12 core checks**,
  exit 0:
  - *Share/stop:* peer tile (Arjun) present; Share on shows "Your screen" +
    highlighted **Stop sharing**; Stop sharing stops; browser-side stop
    flips the control back (`aria-pressed=false`); camera on, then
    browser-side camera stop syncs off. Transcription stayed `off` throughout.
  - *Late consent after switch:* share enable gated (simulated picker);
    pending screenshot shows "Starting share…" disabled + "Waiting for your
    screen choice… Leave stays available."; walked to Acme room; gate
    released — Acme stayed live with `sharing=false`, `sharePending=false`,
    `notice=null`, `screen=null`; sharing then worked and stopped cleanly
    in Acme.
  - *Late denial after Leave:* camera enable gated to reject; Leave clicked
    while pending; denial landed in idle (`camOn=false`, pending false,
    notice null); re-entry via the other room back into Project room joined
    live and the camera worked.
  - Screenshots (`screenshots/`): `share-on.png`, `share-stopped.png`,
    `share-browser-stopped.png`, `camera-on.png`,
    `pending-share-picker-open.png`, `after-late-consent-acme.png`,
    `acme-share-stopped.png`, `after-late-denial-idle.png`,
    `reentry-camera-on.png`. Secret scan of the benchmark text files: no
    JWT/Bearer/key material (token responses are never logged; the throwaway
    LiveKit secret exists only in the harness process environment).
  - One disclosed harness attempt failed before the recorded run: scenarios
    A+B passed all 9 checks, but C's re-entry step timed out — the harness
    teleported into the same room the avatar had just Left in, where rejoin
    is suppressed by design (and the poll's last state was recorded as
    null). The harness now leaves via the other room and returns (the
    genuine leave-and-return) and records poll errors readably; the rerun
    above passed 12/12. The failed attempt's result was not committed.

## Limits / deviations

- **Everything browser-side is simulated.** Media is the DEV MockRoom
  adapter; picker/permission waits are harness gates on the mock setters
  (`__callsDebug.gateNextMedia`/`releaseMediaGate`); browser-side stops are
  the mock's stop-from-browser seams; the second participant is a
  debug-injected peer snapshot because the per-page in-memory mock cannot
  share a room across two pages. The native `getDisplayMedia` picker UI is
  never driven, and no hosted LiveKit room was contacted, so real picker
  behaviour, real browser stop gestures and LiveKit's publication events
  behind the `localDevices` sync are unverified here — the live adapter's
  derivation is covered by controlled-fake unit tests instead.
- **A native picker cannot be dismissed by the page.** If the user Leaves
  while the browser picker is open, the picker stays until the user answers
  or cancels it in the browser UI; the answer is then fenced and any media
  it acquired is released on the abandoned room. There is no API to close
  another platform's picker, and none was invented.
- **Stale release is best-effort on a disconnected room.** The follow-up
  disable on the abandoned room is swallowed on error; in the real adapter
  the preceding `disconnect()` is what stops the tracks. Hosted behaviour
  of that path is unverified (see above).
- `stopSharing` while a *share* request is pending is refused by the same
  pending guard (the button is disabled then anyway); stop becomes available
  the moment the pending request settles.

Files changed (all inside "Owns"): `apps/web/src/calls/{store.ts,store.test.tsx,CallPanel.tsx,CallPanel.test.tsx,room.ts,mockRoom.ts,liveRoom.ts,liveRoom.test.ts,calls.css}`,
`docs/benchmarks/v2/phase3b-media-controls/**` (harness, README, result, screenshots),
this report. Files changed outside "Owns": **none**. Pre-existing untracked
files in the working tree were left untouched and are not staged.

How to verify (sandbox checkout at this commit, dependencies installed):
`pnpm --filter @office/web exec vitest run src/calls/` (170 pass);
`pnpm --filter @office/web typecheck`; eslint on the touched calls files;
`node docs/benchmarks/v2/phase3b-media-controls/media-controls.mjs --server-port 3832 --web-port 5814`
(expect `media-controls-pass`, 12/12) and compare
`screenshots/pending-share-picker-open.png` and `screenshots/share-on.png`.

Requests: none. Open questions: none blocking; hosted two-person media proof
remains a separate, later decision (not this brief).

Next: lead review. Do not start 3B.2 or Phase 5.
