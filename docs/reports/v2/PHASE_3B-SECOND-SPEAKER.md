# V2-3B.1 — recover the second speaker's confirmation

Work package / gate: V2-3B.1 second-speaker (`docs/v2/PHASE_3B_SECOND_SPEAKER.md`),
parent V2-3B. Prerequisite commit: `d6ce225` (branch `codex/v2-0a-baseline`).
Stopping for lead review; **3B.2 not started, no Phase 5, no merge**.

Status: **partial, root cause fixed and demonstrated** — Arjun's confirmation
is no longer lost: the same timing that killed his capture before the fix
saves both speakers after it. Hosted two-person LiveKit acceptance remains
open (forbidden in this assignment and not claimed).

## Cause (isolated first, per brief order)

- **LiveKit track processing exonerated.** Same Arjun clip, same timing,
  app recognizer bound to (a) raw `getUserMedia({audio:true})` track and
  (b) installed LiveKit SDK 2.23 `createLocalAudioTrack()` track (created
  locally, never connected/published): identical `getSettings()`
  (48 kHz mono, echoCancellation/noiseSuppression/autoGainControl true in
  both), identical finals (6), identical error at ~8.03s. A no-processing
  LiveKit diagnostic (44100 Hz stereo, all processing off) behaved the same.
  Track mute ticks: 0 in every run; speech loudness present in-clip.
- **Chrome `no-speech` lifecycle was fatal in the product.** With recognizer
  start at track creation, Arjun's 14s leading silence produces an engine
  `no-speech` error + `end` at 8.03s (before first interim at 14.8s). The
  recognizer itself restarts on `end` and finals flow (6 in isolation) —
  but the product recognizer forwarded `no-speech` to the store, whose
  `handleRecognitionError` disposed capture and set
  `transcription: "unavailable"` permanently. Maya's 6s lead reaches speech
  before the timeout, which is why only the second speaker was lost.
  Delayed-start runs (start at +16s, speech imminent) show no error,
  matching the demonstration's asymmetry.
- **Fix:** the recognizer treats `no-speech` as expected lifecycle in
  continuous mode and does not forward it; the existing `onend` restart
  rebinds the same published track. Consent, track binding, mute fencing,
  stop and room changes unchanged; no phrase/name/date special-casing.

## Done

- **Isolation before/after** (`second-speaker-probe.mjs`, 7 conditions × 2):
  Arjun delay-0 app-level errors **1 → 0** on raw, LiveKit-default and
  LiveKit-no-processing tracks (engine still records Chrome's `no-speech`);
  finals unchanged (Arjun 6/5, Maya 4). Counters + relative ms only; no
  transcript text in artifacts (verified by scan).
- **Integrated trace** (`second-speaker-integrated.mjs`): isolated stack,
  real server admission (`POST /calls/token` → `live:` session, throwaway
  loopback LiveKit config, never connected), server-buffered finals,
  supplanted single save; MockRoom media adapter + real fake-device tracks;
  normal rendering (no rAF freeze — in-page activations + page-clock stamps
  replaced Playwright clicks, which starved under software rendering).
  Arjun opt-in scheduled in-page to land with >8s leading silence.
  - Before: Arjun `unavailable` (engine `no-speech` at opt-in+12.2s incl.
    handler queue lag), 0 sent finals, saved meeting **Maya-only (5 lines)**.
  - After: Arjun engine `no-speech` ×3, each followed by restart, capture
    stayed `on`, finals sent; saved **16 lines (Maya 5, Arjun 11)**,
    exactly one meeting, go-live unchanged (`2026-11-15`, fixture extractor
    0 proposals — disclosed, not claimed).
  - Mute: held across Maya's control-phrase loop window (loop 5 after;
    loop 3 before) with zero sent/received counter movement; explicit
    resume restored finals. One in-flight engine final reached Maya's
    engine during mute settle in an earlier run but was fenced (0 sent).
- **Monotonic trace counters** (DEV-only `__callsDebug.captionStats()` +
  received counters in the captions store): per-speaker send/receive counts
  for the page lifetime; no text. Unit-tested incl. fencing (muted segments
  never count) and clear/list-cap independence.
- **Regression test:** recognizer `no-speech` → no `onError`, `end` restart
  still binds the same track, later finals delivered.

## Evidence

All application runs/tests in Docker Cloud sandbox
`sbx_001m8gx71gkcpwdnhzr24mn3ezg` (`Commonplace-second-speaker` checkout from
`git archive d6ce225` + scoped sync; isolated ports 3797/5797; shared demo
untouched). No hosted LiveKit connections, secrets read/transferred, paid
calls, physical microphones or local app/test runs. The isolated server's
LiveKit secret was generated per run inside the harness process env and
never logged/persisted; artifacts scanned clean (no JWT material, no
transcript text — zero `December` markers).

Committed under `docs/benchmarks/v2/phase3b-second-speaker/`:
`isolation-before.json`, `isolation-after.json`, `integrated-before.json`,
`integrated-after.json`, `screenshots/{prompt,live,muted,after-end}-maya-{before,after}.png`
(panel states: prompt, transcription on, paused/muted, after end).

Checks (sandbox, fixed code): calls unit suite **140 passed** (14 files,
incl. 3 new counter tests + 1 no-speech regression); `pnpm typecheck`
3/3; root `pnpm lint` 3/3; web build exit 0 (pre-existing chunk warning);
e2e `e2e/calls.spec.ts` **3/3 passed**. Full `pnpm test` exit 1 solely from
23 pre-existing `@office/server` Postgres-suite failures in the sandbox's
shared demo DB (`column "client_request_id" does not exist`; 598 passed,
13 skipped) — this diff touches no server files. Extra disclosed runs: one
integrated before-attempt with lucky opt-in offset (both saved) superseded
by the deterministic scheduled-opt-in pair; one harness syntax fix rerun.
No aggregate participant-minute limit was needed (zero hosted minutes);
the limit-across-retries requirement is noted for future hosted runs.

Cleanup: own stack/browsers stopped, test ports free (verified), no
harness processes remain. Sandbox checkout + result JSONs retained under
`~/workspace` (`Commonplace-second-speaker`, `second-speaker-*.json`) for
lead rerun; source tarball removed.

## Deviations / limits

- Integrated media boundary is the MockRoom test adapter (hosted LiveKit
  forbidden here); recognizer-on-LiveKit-track is isolated with a locally
  created, unpublished SDK track. **Published-track recognition in a real
  hosted two-person room remains unverified** — the remaining gap to
  hosted acceptance, with the 3B.2 session/transcript work.
- Transient engine errors other than `no-speech` (e.g. `network`) still
  fail closed to the visible `unavailable` notice + Start button (existing
  behaviour, unchanged; not observed in these runs).
- DEV-only caption counters added under `apps/web/src/calls/**` (counts
  only, no text); production path unaffected.

Files changed: `apps/web/src/calls/captions/{recognizer,store,index}.ts`,
`recognizer.test.ts`, `store.test.ts`, `apps/web/src/calls/{store,CallPanel}.tsx`,
`store.test.tsx`, `scripts/v2-baseline/phase3b/spoken/{second-speaker-probe,second-speaker-integrated}.mjs`,
spoken `README.md`, `docs/benchmarks/v2/phase3b-second-speaker/**`, this
report. Nothing outside "Owns"; no server/contract/dependency changes.
Existing passing assertions preserved (calls suite 136 → 140, additions only).

Requests: lead review of (1) the `no-speech` lifecycle fix, (2) DEV counter
surface, (3) hosted-run allowance accounting before any further LiveKit use.
No 3B.2 started.

How to verify (sandbox checkout at this commit): `pnpm install
--frozen-lockfile`; `pnpm --filter @office/web exec vitest run src/calls`;
`node scripts/v2-baseline/phase3b/spoken/second-speaker-probe.mjs --clips
~/workspace/spoken-clips --out iso.json`; `node
scripts/v2-baseline/phase3b/spoken/second-speaker-integrated.mjs --clips
~/workspace/spoken-clips --out int.json --shots shots --label after`.

Next: lead review. Do not start 3B.2 or Phase 5.

---

## Lead-review follow-up (same assignment, 14 December 2026)

Scoped follow-up per `PHASE_3B-SECOND-SPEAKER-review.md`. Prior artifacts
preserved untouched; new evidence in `integrated-followup.json` +
`*-followup.png` screenshots. One bounded cloud scenario (normal rendering,
synthetic inputs, sandbox only). No hosted LiveKit, paid calls, credentials,
DB/broad suites, or new phase.

**Correction to the delivery report above:** the claim "explicit resume
restored finals" was wrong. Both committed artifacts show
`afterResumeTranscription: "paused"` and a timed-out resume poll; the
harness had clicked Resume while the button was still disabled during the
unmute lag, and its classification ignored that failure. Arjun's 11 saved
lines accrued while he was never muted; Maya's saved lines were pre-mute
finals. The resume claim is withdrawn and re-tested below.

### Finding 1 — resume verified segment by segment (this run)

- Unmute completed and the Resume button was observed **found and enabled**
  (`buttonDisabledAtClick: false`, `micOn: true` at baseline) before clicking.
- Transcription returned to **`on`**; a new Maya final was **accepted-sent**
  after resume (acceptedFinal 7 → 8+; resumed screenshot shows
  "Transcription on" with the mic live).
- **Peer receipt was NOT observed**: Arjun's received-Maya-final counter
  stayed at the pre-resume baseline (7) through the bounded 30s receipt
  poll, so the run classification is **`resume-failed`**, not a pass.
  Saved Maya lines (8) exceed the pre-resume accepted baseline (7) by one,
  so at least one post-resume final reached the server buffer; whether the
  receipt miss is main-thread starvation lag (two software-rendered pages),
  a server drop path (rate limit / player lookup — broadcast precedes the
  buffer fence in `transcript.ts`, but no client error telemetry was
  captured), or timing is **unresolved** and reported as such. No rerun was
  made (single-scenario instruction).

### Finding 2 — counter layers distinguished; confirmation checked in memory

New accepted-send counters (`captions/sender.ts`, exposed via
`captionStats()`) now separate: recognizer segments handed to the send path
(blank-inclusive), accepted sends (validated), peer receipt, saved lines.
In this run Maya's sentFinal equalled acceptedFinal at every recorded
transition (7→11) and Arjun's likewise — no blank recognizer finals
occurred, so the earlier 9-sent/5-saved gap is not explained by blank
filtering this run; Maya accepted 11 by the post-resume snapshot but 8
lines saved, Arjun accepted ≥8 by save with 8 saved. The harness compared
Arjun's actual saved lines **in memory** (sandbox process only) and
persists flags only: `confirmedDateSaved: true` (December twelfth in
Arjun's joined saved text), `suggestedDateSaved: true`,
`controlPhraseLineCount: 4` (pre-mute loops, spoken unmuted; mute-window
counters themselves stationary). Exactly one meeting; record date unchanged.

### Finding 3 — cumulative hosted-usage guard (no connections made)

- New `hosted-guard.mjs` + seeded append-only ledger
  (`docs/benchmarks/v2/phase3b-spoken/hosted-usage-ledger.json`, seeded
  7.4 min/participant from the pilot report). Default DENY without
  `COMMONPLACE_HOSTED_ALLOWANCE_MINUTES_PER_PARTICIPANT` (verified
  allowance); cumulative + planned must fit; usage never resets per attempt.
- Preflight wired before any credential/token read in `mint-tokens.mjs`,
  `spoken-demo.mjs`, `livekit-media.mjs`; connecting scripts record measured
  minutes at finalize. Verified in sandbox: no-allowance deny,
  cumulative-over-allowance deny, exact-fit allow, record-then-deny, and
  both scripts refuse pre-credential/pre-token (exit 1, no tokens file).
  Zero hosted connections in this follow-up.
- No database checks were run (review scope excludes broad suites), so the
  isolated Auth procedure was not invoked; the earlier server-suite
  failures remain the documented demo-DB schema drift.

Checks (sandbox): syntax ok ×5 scripts; calls unit suite **141 passed**
(new accepted-send counter test); web typecheck + lint clean.

Files changed in follow-up: `apps/web/src/calls/captions/{sender,index}.ts`,
`sender.test.ts`, `apps/web/src/calls/{CallPanel.tsx,store.ts}` (comment),
`scripts/v2-baseline/phase3b/spoken/{hosted-guard,mint-tokens,spoken-demo,livekit-media,second-speaker-integrated}.mjs`,
seeded ledger, follow-up artifacts/screenshots, spoken README note, this
addendum. Nothing outside "Owns".

Unresolved for lead: (1) post-resume peer-receipt lag/miss in one bounded
run — needs client-error telemetry or a less starved browser to isolate;
(2) hosted allowance value itself (owner/lead verification) before any
further LiveKit use. Next: lead review. Do not start 3B.2 or Phase 5.

---

## Post-resume caption follow-up (same assignment, 14 December 2026)

Per `PHASE_3B-RESUME-review.md`. Prior artifacts preserved. Temporary
server instrumentation was applied **only in the sandbox cloud checkout**
(counters only, no transcript text, no wire changes) and restored to
pristine afterwards (verified: zero instrumentation remaining, no server
files in this commit). Harness snapshots now distinguish measurement
failures from valid zeros (`snapshotFailures`, receipt
`validSnapshots/failedSnapshots/status`, dual post-resume snapshots).

### First divergence traced: server limiter drops finals in interim floods

Instrumented reproduction (`integrated-resume-diag.json` +
`server-caption-diag-repro.log`): zero parse failures, zero
player-missing, zero fenced finals — but Maya accumulated
**`rateLimitedFinal: 2`**, each immediately after a run of dropped
interims at a burst end (e.g. received 112–117 interims limited, then the
final at 118 limited). The server's 30/s per-client budget is shared by
interims and finals, so a final landing in an interim flood is dropped
entirely (no broadcast, no buffer) — client-side it still counted as an
accepted send. That is the first divergence (validated send → server
handling) and explains the earlier post-resume receipt miss: the specific
finals the receipt poll waited for were dropped at the limiter. Arjun
never tripped it (slower interim rate). Receipt itself worked in the
reproduction (valid snapshots, `received`), so browser-load/backlog was
not the primary cause.

### Fix (client paths only) and targeted verification

`captions/sender.ts`: finals always send immediately; interims are spaced
to ≥125ms (8/s) with excess dropped client-side instead of consuming the
shared budget. Server limiter unchanged as safeguard; no interim speech
is promoted and no test-phrase tuning. Unit regression: flood test proves
interims throttled, finals never delayed/dropped, counters exact
(calls suite **142 passed**, web typecheck/lint clean in sandbox).

Verification run (`integrated-resume-verify.json` +
`server-caption-diag-verify.log`, instrumentation still on in sandbox):
**zero** rate-limited events of either kind; resume pass with observed
receipt (valid snapshots, 0 failures); Maya acceptedFinal 7 at
post-resume snapshot with 8 saved Maya lines (one further final before
End), Arjun 6 accepted / 6 saved; both date flags true; mute stationary
(sent and accepted); exactly one meeting, date unchanged. Interim volume
at the server fell accordingly (Maya acceptedInterim 24 vs 247 listener
segments; the rest throttled client-side by design).

### Hosted guard hardening (same review)

Connecting scripts now account from the **first join attempt** (not
both-live) and arm a **hard elapsed cutoff** at the planned maximum
(`armHostedDeadline`): `spoken-demo` finalizes+exits on cutoff;
`livekit-media` forces browser-close unwind into its recording finally.
Partial joins and crashes therefore still record usage. Verified by
syntax checks, pure-helper checks in sandbox, and existing default-deny
refusals; no hosted connections were made (and none may be until the
allowance value is owner/lead-verified). Helper behavior only was tested
— the connecting scripts were not run hosted.

### Remaining open

- Hosted two-person LiveKit acceptance (published-track recognition in a
  real room) — still unverified, still paused pending allowance verification.
- Interim caption smoothness at 8/s cap is a deliberate trade (finals
  protected); Chrome interim bursts were far denser than that in tests.
- One reproduction + one verification run only, per instruction; no
  benchmark loop. Files changed: sender + tests, integrated harness,
  hosted guard + two connecting scripts, README/report notes, new
  artifacts (`integrated-resume-{diag,verify}.json`, server diag logs,
  screenshots). No production server or wire changes.

Next: lead review. Do not start 3B.2 or Phase 5.
