# V2-3B.1 spoken two-speaker demonstration harness

`docs/v2/PHASE_3B_SPOKEN_WORKFLOW.md` (V2-3B.1). Everything heavy runs in the
existing Docker Cloud sandbox `sbx_001m8gx71gkcpwdnhzr24mn3ezg` on isolated
loopback ports (server 3794, web 5794). The shared demo (5173/2567) is never
touched. The only local work is editing and `mint-tokens.mjs`.

## Run order

1. **Clips (sandbox).** Generate synthetic TTS WAVs played as fake
   microphones (`--use-file-for-fake-audio-capture`). Needs `edge-tts`
   (sandbox venv/`~/.local/bin`) or `espeak-ng`, plus full `ffmpeg` for the
   MP3 decode (the Playwright-bundled ffmpeg cannot decode MP3).
   ```bash
   node scripts/v2-baseline/phase3b/spoken/make-clips.mjs --out ~/workspace/spoken-clips
   ```
   Maya (Aria voice): 6s silence, *"I suggest we move the Acme go-live to
   December fifth."*, 6s silence, *"This muted sentence must never be heard
   by anyone."* (control), 2s silence. Arjun (Christopher voice): 14s
   silence, *"Confirmed. The Acme go-live moves to December twelfth."*,
   3s silence. Files loop in Chrome; `probe.wav` is the 2s-lead feasibility
   sentence.

2. **Native speech feasibility first (sandbox).** One bounded attempt of
   `SpeechRecognition.start(fakeMicTrack)` in cloud Chrome:
   ```bash
   node scripts/v2-baseline/phase3b/spoken/speech-probe.mjs \
     --wav ~/workspace/spoken-clips/probe.wav --out speech-probe.json
   ```
   Exit 0 = final received; 3 = no final (recorded error in the JSON; do
   not loop-retry); 2 = harness error.

3. **Token grants (local, owner's machine).** The only script that reads
   LiveKit credentials:
   ```powershell
   node scripts/v2-baseline/phase3b/spoken/mint-tokens.mjs --out $env:TEMP\opencode\spoken-tokens.json
   sbx --cloud cp $env:TEMP\opencode\spoken-tokens.json sbx_001m8gx71gkcpwdnhzr24mn3ezg:/home/agent/workspace/spoken-tokens.json
   # delete the local copy immediately after transfer
   ```
   Two 15-minute grants (900s TTL; the connected bound is measured
   separately), one unique room `spoken-3b-<run>`, identities
   `maya-<run>` / `arjun-<run>`. Tokens are never printed; stdout carries
   room/identities/expiry only.

4. **Demonstration (sandbox).**
   ```bash
   chmod 600 ~/workspace/spoken-tokens.json
   node scripts/v2-baseline/phase3b/spoken/spoken-demo.mjs \
     --tokens ~/workspace/spoken-tokens.json --clips ~/workspace/spoken-clips \
     --out ~/workspace/spoken-result.json --shots ~/workspace/spoken-shots
   ```
   The harness spawns its own stack (server via tsx, web via Vite dev on
   127.0.0.1; dev auth; in-memory repo; FixtureLlm; **no** LiveKit or LLM
   credentials in the server env), drives two Chrome contexts through the
   real UI, and kills the stack + deletes the tokens file in `finally`.

## Test bridge (disclosed deviations from the pure product path)

- **Token endpoint intercepted.** The cloud server runs with calls off (no
  LiveKit secret may be transferred), so each browser context intercepts
  `POST /calls/token` and fulfils it with the locally minted grant. The UI
  prompt/join/microphone/recognizer/caption/End paths are the real product
  code. Avatar zone admission is performed in the UI (both avatars stand
  in the project room) but is **not** enforced by the token endpoint.
- **Room name.** Unique test room, not `${workspaceId}--${zoneId}`.
- **Session id.** Token metadata is an ordinary unprefixed UUID
  idempotency key. A server-minted `live:` session id would be rejected
  recoverably because this server never minted it; the ordinary key keeps
  the legacy client-transcript save path and its replay protection.
- **Extraction.** FixtureLlm only (no provider credential may be
  transferred, and remaining Ember budget could not be verified for this
  task). The fixture extracts proposals only for the exact Acme scripted
  transcript, so arbitrary spoken dates produce **zero** proposals. The
  demo therefore proves speech → captions → one saved meeting → no
  autonomous record change, and reports the approval/Ask-after-approval
  steps as blocked by extractor configuration — never as passed.
- **Human actions.** If proposals existed, reject/approve would use the
  real `POST /proposed-changes/:id/{reject,approve}` API (the same calls
  the drawer buttons make), driven by the harness.

## Outcomes (14 December 2026, attempt 5 + probes)

See `docs/reports/v2/PHASE_3B-SPOKEN.md` for the full checkpoint. Headlines:
native speech probe finalled correctly in cloud Chrome 156; real LiveKit
audio flowed both ways; mute excluded audio; End saved exactly one meeting
with no autonomous record change. Blockers: recognizer finals on the
LiveKit-published track were sparse (Arjun's confirmation never finalled,
despite plentiful finals on the raw fake track), and the fixture extractor
produced zero proposals for arbitrary spoken dates, so reject/approve and
cited Ask-after-approval remain unverified.

Practical lessons baked into the harness: launch it detached
(`setsid nohup ... < /dev/null &`) or the exec-session teardown kills it;
freeze both render loops after the prompts and *before* the join clicks or
LiveKit PC establishment can starve and retry past the join poll; scope the
End-meeting click to the `Call controls` toolbar (two End buttons exist);
screenshots are best-effort with timeouts under SwiftShader contention.

## Second-speaker follow-up (14 December 2026)

`docs/v2/PHASE_3B_SECOND_SPEAKER.md` (V2-3B.1 second speaker): recover the
confirmation lost in the demonstration above. Two added harnesses, both
sandbox-only and with **no hosted LiveKit connection**:

- `second-speaker-probe.mjs` — isolation: the app recognizer bound to a raw
  `getUserMedia` track vs a locally created LiveKit SDK track (never
  connected/published), same Arjun clip and demo timing (recognizer start at
  track creation vs +16s), Maya as control. Outcome: raw and LiveKit tracks
  behave identically (same settings, same finals); Chrome fires `no-speech`
  after ~8s of leading silence before first speech, which the product store
  treated as fatal, permanently disabling capture — the lost confirmation.
  The recognizer now treats `no-speech` as lifecycle (its `onend` restart
  rebinds the same track). Before/after: app-level errors 1 → 0 in all three
  Arjun delay-0 conditions, finals unchanged (6/5/4).
- `second-speaker-integrated.mjs` — integrated trace on an isolated stack:
  real server admission (throwaway loopback LiveKit config; `live:` session),
  MockRoom media adapter with real fake-device tracks, normal rendering (no
  rAF freeze), monotonic per-speaker counters
  (`__callsDebug.captionStats()`) at recognizer/send/server-receipt/peer/save
  boundaries. Arjun's opt-in is scheduled in-page to land with >8s of leading
  silence. Before: Arjun `unavailable`, 0 sent finals, saved meeting
  Maya-only. After: both speakers final, saved 16 lines (Maya 5, Arjun 11),
  mute held across the control-phrase window with zero counters moving,
  exactly one meeting, record date unchanged.

Evidence: `docs/benchmarks/v2/phase3b-second-speaker/` (isolation +
integrated before/after JSON, screenshots). Report:
`docs/reports/v2/PHASE_3B-SECOND-SPEAKER.md`. Still open: real hosted
two-person LiveKit acceptance (publication/recognition on the published
track in a real room) and the 3B.2 shared-transcript/session work.

Lead-review follow-up (same day): the earlier resume claim was incorrect
(both artifacts show paused + resume timeout; harness clicked a disabled
button). `hosted-guard.mjs` now enforces a cumulative per-participant
allowance across retries (seeded ledger
`docs/benchmarks/v2/phase3b-spoken/hosted-usage-ledger.json`; default DENY
without `COMMONPLACE_HOSTED_ALLOWANCE_MINUTES_PER_PARTICIPANT`) and is wired
as preflight into `mint-tokens.mjs`, `spoken-demo.mjs` and
`livekit-media.mjs` before any credential/token read. No hosted run may
proceed until the owner/lead verifies the allowance value. The bounded
follow-up integrated run (`integrated-followup.json`) verified enabled-
button resume → state on → new accepted final sent, with the December
12 confirmation present in Arjun's saved lines (in-memory check, flags
only); peer receipt within the bounded window was not observed
(classification `resume-failed`, unresolved — see report addendum).

Post-resume caption follow-up: sandbox-only server instrumentation
(counters, no text; restored afterwards) traced the first divergence to
the server's shared interim+final rate limiter dropping Maya finals in
interim floods (`rateLimitedFinal: 2` in `integrated-resume-diag.json`).
The client sender now spaces interims to ≥125ms and never throttles
finals; verification (`integrated-resume-verify.json`) shows zero
rate-limited events, observed peer receipt, and both date flags saved.
Connecting hosted scripts also now account from the first join attempt
with a hard elapsed cutoff armed there (partial joins/crashes count).

## Spoken-approval downstream proof (14 December 2026)

`approval-downstream.mjs` + `approval-server.mts` complete the stages after
captions (`docs/v2/PHASE_3B_SPOKEN_APPROVAL.md`): one meeting saved through
the real `live:` path, Maya's suggested 2026-12-05 rejected and Arjun's
confirmed 2026-12-12 approved in the real drawer UI, and Arjun's fresh Ask
answering 2026-12-12 with a citation (2026-11-15 before the decisions; the
original commitment stays 2026-11-15). Stage boundaries, disclosed in the
result JSON: speech is not rerun (recognizer double emits the captured
wording, numeric day + explicit year added for product date grounding);
extraction is a labelled injected response in the isolated harness server
(live Ember blocked — the $20 allowance is unverified and keys must not be
transferred; zero provider calls); admission, caption transport, live-key
save, pipeline grounding/conflict mapping, drawer, approval records and
Ask are the real product paths. Cards are selected from rendered drawer
DOM only, never by searching a serialized response. Evidence:
`docs/benchmarks/v2/phase3b-approval/` (`result.json` final pass,
`attempt-1..4.json` disclosed failures, screenshots). Report:
`docs/reports/v2/PHASE_3B-SPOKEN-APPROVAL.md`.

## Bounds

Two participants, one private room, audio only, one connected session
(token TTL 600s; measured connected minutes recorded in the result JSON).
No recording, no physical microphones, no personal data, no new
providers/accounts/hosting. Screenshots are synthetic UI only.
