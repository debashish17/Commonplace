# V2-3B.1 — two-speaker spoken workflow demonstration

Work package / gate: V2-3B.1 (`docs/v2/PHASE_3B_SPOKEN_WORKFLOW.md`), parent V2-3B.
Prerequisite commit: `20394f9` (branch `codex/v2-0a-baseline`). Stopping for lead
review; **3B.2 not started, no Phase 5, no merge**.

Status: **partial** — real two-speaker LiveKit audio, real in-app captioning of
Maya's speech, mute exclusion, and single-meeting save all demonstrated in cloud
Chrome; Arjun's confirmation never finalised as captions, and reject/approve +
cited Ask-after-approval are blocked by the fixture extractor (labelled below,
not claimed).

## Done (actual outcomes)

- **Native synthetic speech feasibility first (cloud Chrome 156, one bounded
  attempt): PASS.** `speech-probe.mjs` on `probe.wav` ("…November twenty-second…"):
  gate passed (Chrome/156, `start.length=0` as expected), fake-track RMS was
  silent through the 2s lead then speech (max 0.49), interims streamed, and the
  first final landed at 6.18s — *"the deadline is November 22nd 2026"* — no error.
  A 75s counting probe on `maya.wav` (raw track) finalled **every** burst
  (6 finals, suggest/control alternating, no errors/ends).
- **Real LiveKit transport (independent media probe):** both participants joined
  one unique room via the app `LiveCallRoom` adapter, published fake-mic tracks,
  and Arjun's analyser measured Maya's speech (RMS max 0.128). Maya-side RMS
  setup raced Arjun's track subscription (0 elements) — a harness race superseded
  by the demo's both-direction RMS below. Connect 13.6s/27.5s, publish 13.6s/24.0s
  in that probe; 36s connected.
- **Two-speaker UI demonstration (attempt 5, the retained run):** both users
  walked into the project room, saw the explicit prompt (zero token fetches
  before choice), joined with microphone (1 bridged token fetch each,
  `{"zoneId":"project_room"}`), saw each other as peers, and opted into
  transcription (both `on`, no notices — recognizer bound to the published
  LiveKit tracks through the real store path). Remote audio both ways:
  Maya-receiving-Arjun RMS max 0.322, Arjun-receiving-Maya max 0.522.
  Maya's suggestion finalled with correct attribution on both pages
  (*"I suggest we move the Acme go live to December 5th"*; ASR variant
  *"remove"* on some loops). **Arjun's confirmation never finalled** (0 Arjun
  lines in the saved transcript; 48 interim lines per page — interims flow,
  finals do not flush reliably on the LiveKit track; raw-track probe finals
  every burst, so this is specific to the LiveKit-published-track path).
- **Mute excludes:** after Maya's Mute, transcription paused (fenced), Arjun's
  remote RMS stayed exactly 0 across the 24s mute window (96 samples) while
  Maya still received Arjun (max 0.159), and no new finals arrived during mute.
  The control phrase in the saved transcript was captioned *before* the mute
  (it loops unmuted), not during it — mute exclusion itself held.
- **End once → exactly one meeting:** Maya's End posted 201 (meeting
  `05a392f6…`, 0 proposed changes); Arjun's subsequent Leave replayed 200 with
  the same meeting id — single-winner idempotency on the bridged ordinary key.
  End-to-post 11.0s (includes the harness's own post poll). Transcript repeats
  Maya's looped lines (12 lines, duplicates/split fragments noted; no incorrect
  speaker attribution on lines that landed).
- **No autonomous record change:** Acme go-live stayed `2026-11-15` before End
  and after End (verified via `/projects/:id/status` as both users). With zero
  proposals this is necessarily trivially true.
- **Ask as second user:** Arjun asked "When is the Acme go-live?" → *"I don't
  have a record of that."* (abstention; screenshot shows My day still carrying
  the unchanged 2026-11-15 commitment).

## Blocked / not claimed

- **Reject suggestion / approve confirmed date: not offered.** The isolated
  stack runs `FixtureLlm` (no credential may be transferred; remaining Ember
  budget could not be verified for this task), which proposes changes only for
  the exact Acme scripted transcript. Arbitrary spoken dates yielded a
  summary-only meeting with **zero proposals** (the harness's API
  reject/approve step therefore had nothing to act on). No arbitrary-speech
  extraction is claimed. Smallest unblock: provision the authorised
  `muse-ember-1.1` transport in the isolated deployment's own env (owner/lead
  action, never a test-side credential transfer), or the 3B.2 server-side
  speech decision.
- **Arjun confirmation captions: omitted** (see recognizer finding above).
  Smallest product investigation: compare recognizer finals on the raw
  `getUserMedia` track vs the LiveKit-published track (LiveKit default audio
  constraints — echoCancellation/noiseSuppression/autoGainControl — are the
  prime suspect), and the app recognizer's restart/final handling under
  continuous mode. No product code was changed in this task.
- **Join robustness under render load:** without freezing, LiveKit PC
  establishment repeatedly failed (`could not establish pc connection`,
  region retries) while two SwiftShader pages rendered, leaving the
  "Joining the call…" spinner past a 240s poll with no timeout/retry surfacing.
  Freezing render loops before joining (harness-only) made connect setup
  449–511ms. Real-GPU browsers will differ; the indefinite joining state is
  worth a product look.
- **Ask-after-approval cited answer:** unverified (blocked above; Ask currently
  abstains under the fixture V2 plan even though the saved meeting summary
  exists).

## Evidence

All heavy work in Docker Cloud sandbox `sbx_001m8gx71gkcpwdnhzr24mn3ezg` only
(fresh `git archive 20394f9` checkout `Commonplace-spoken`, frozen install;
isolated loopback stack 3794/5794; shared demo 5173/2567 health-checked before
and after, untouched; TTL extended +3h at start). Committed under
`docs/benchmarks/v2/phase3b-spoken/`: `speech-probe.json`, `speech-count.json`,
`livekit-media.json`, `spoken-demo.json`, `screenshots/{prompt-maya,
live-captions-maya,maya-muted,ask-arjun}.png`. Secret scan clean (no JWT or
token-param values in any artifact; console logs redacted in-harness).
Sandbox cleanup verified: no harness processes, tokens file deleted, own stack
down, LiveKit room list back to 0, local token copies deleted after transfer.

Attempts (all disclosed): demo 1 died with its exec session (fixed by detached
`setsid` launch) and hit the join timeout; demo 2 died on a 30s screenshot
timeout before joining; demo 3 exposed the PC-establishment failure above;
demo 4 completed live/caption/mute phases but missed End (strict-mode selector,
two End buttons) and used a 180s caption wait; demo 5 (retained) completed with
toolbar-scoped End, 120s caption wait, and corrected mute accounting. The media
probe's first run crashed on a harness `join`/`path.join` shadowing bug (fixed).

Timings/usage: stack ready ~2s; pages online ~70s; LiveKit connect setup
449–511ms (attempt 5, frozen) vs 10–20s cold (media probe); speech-to-first-final
~4s after speech onset on the raw probe, but sparse/delayed on LiveKit tracks;
end-to-post ~11s. Connected time: media probe 36s; demo attempt 4: 3.74min;
attempt 5: 3.02min per participant — every session under the 5-minute bound;
cumulative joined time across sessions ≈7.4min/participant (attempts 1/3 only
briefly signal-joined) — flagged for the lead's allowance interpretation.
LiveKit auth verified read-only (`listRooms` = 0 before/after); audio only, two
participants, unique rooms, no recording/add-ons/accounts.

Checks: `node --check` clean on all four scripts (local + sandbox). No product,
shared-contract, server, dependency or e2e files changed, so unit/lint/typecheck
suites are unaffected; verification was the sandbox executions above (exit/result
JSONs retained). `e2e/live-meeting.spec.ts` needed no adjacent change.

## Deviations / bridge (see harness README for the full list)

Token endpoint intercepted with locally minted grants (server calls off; zone
admission performed in UI, not enforced by the endpoint); unique test room
names; ordinary unprefixed session idempotency key instead of a server `live:`
session; dev-mode servers (Vite dev + tsx) rather than a production build, to
retain the DEV walk/state hooks; fixture extraction; human approve/reject would
have used the real API path (none offered). Generated WAVs are not committed —
`make-clips.mjs` regenerates them (edge-tts preferred; espeak-ng fallback).

Files changed: `scripts/v2-baseline/phase3b/spoken/{README,make-clips,
speech-probe,mint-tokens,livekit-media,spoken-demo}.mjs` (README + 5 scripts),
`docs/benchmarks/v2/phase3b-spoken/**`, this report. Nothing outside "Owns".

Requests: lead decision on (1) provisioning authorised Ember transport in the
isolated deployment env, (2) recognizer-on-LiveKit-track finals investigation,
(3) allowance accounting interpretation. No 3B.2 contract work started.

How to verify: sandbox checkout at this commit — run `make-clips.mjs`, then
`speech-probe.mjs` (expect `final-received`), mint tokens locally, transfer,
chmod 600, run `spoken-demo.mjs` detached; compare `spoken-result.json` checks.

Next: lead review. Do not start 3B.2 or Phase 5.
