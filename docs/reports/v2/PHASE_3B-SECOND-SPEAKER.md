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
