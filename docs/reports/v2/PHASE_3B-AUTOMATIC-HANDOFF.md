# V2-3B.3 — automatic meeting handoff (integrated meeting end to human review)

Work package / gate: V2-3B.3 (`docs/v2/PHASE_3B_AUTOMATIC_HANDOFF.md`), parent V2-3B (Phase 3B live meetings; G3/G4 unchanged and not claimed). Prerequisite `aa293d3` (+ brief commit `87f20b5`); owner authorised Phase 3B.3 on 15 December. Implementation on `codex/v2-0a-baseline`. **Stopping for lead review. No Phase 5, hosted LiveKit, provider evaluation spend, keys, new services/dependencies, shared-contract or migration changes.**

Status: passed for the scoped handoff below, with the stated simulated boundaries.

## Done

- **Bounded server drain before the authoritative snapshot (`apps/server/src/http/routes.ts`).** A live end (named `liveEnd` or legacy live key, durable and in-memory paths alike) now polls the participant-checked session view until segment/overflow/gap counts are unchanged for 2 consecutive polls (100ms) or 2000ms elapse, then snapshots. The durable session stays `active` during the wait, so finals already in flight still commit and are included. The ending is announced to the zone (`call_session drained`) once the view is non-empty or provably incomplete — an empty end answers no-speech without fencing the still-live call. Incomplete/empty/expired/forbidden outcomes keep their exact 3B.2 codes and save nothing.
- **One in-flight end per session (same file).** Concurrent duplicate live ends (two participants pressing End together, a retry while extraction runs) queue on a per-(workspace, session) slot (bounded 60s wait); on acquiring it the waiter re-checks the committed replay and returns the winner's original result — no duplicate inference. If the winner saved nothing, the waiter proceeds with its own attempt. Sequential retries keep replaying via the existing atomic save. Bounds are exported constants, injectable via `HttpRoutesOptions` for tests.
- **Client capture drain (`apps/web/src/calls/captions/sender.ts`, `store.ts`).** `flushPendingCaptions` resends each pending scoped final once (identical payload) and waits, bounded (2000ms), for post-commit acks — tracked by segment id through a waiter registry, so an ack arriving after the pending entry was fenced/cleared still counts and a cleared map can never fake a flush. `drainCaptionsForEnd` stops new capture first, then flushes. Both explicit End controls (call bar, transcript panel) await it before posting (re-snapshotting segments while still fenced to the originating call); last-person-out starts the flush synchronously before `call_leave`/context-clear revokes admission, and posts after the bounded wait. Leaving with peers present posts nothing, as before — Leave and End-for-everyone stay distinct; a disconnected participant's committed finals remain in the session and are saved by whoever ends.
- **Processing visibility + direct review (both participants).** The ender's bar shows "Ending meeting…" (disabled, `meeting-ending` status); the peer receives the `drained` announcement while processing ("This meeting is ending — final captions are being collected…") and the `closed` announcement + saved notice with a **Review proposed changes** button after save. A saved bar End opens the approvals drawer directly; the transcript panel offers the same button after its End. Delivery is one window event (`calls/reviewAccess.ts`) listened to by `RightDrawer` (review UI): it opens the drawer on Approvals — meeting summary + cited speaker-excerpt proposals — with no ids carried and no access granted (all reads stay participant/workspace-checked). Rejection leaves records unchanged; approval applies through the existing paths; a second participant's fresh Ask cites the approved value (browser proof).
- **Preserved:** exact Acme fixture demo, paste path, consent/track binding, participant-only live reads, listen-only admission, origin-bound recovery (parked copies are now re-snapshotted after the drain, still never auto-submitted), legacy unprefixed ends. No shared contract, migration, dependency or service change was needed: the drain reuses the existing `call_session` vocabulary and the existing session views.

## Evidence

All heavy work ran in Docker Cloud `sbx_001m8gx71gkcpwdnhzr24mn3ezg` only, in a separate workdir (`Commonplace-handoff`, transferred by git archive of `87f20b5` + scoped overlay; people/catalogue/model assets excluded from the transfer and copied in sandbox-locally only for the browser scene). Disposable Postgres `phase3b3_handoff` in the sandbox-local Supabase (dropped after; demo on 2567 verified healthy before and after). No provider or hosted LiveKit calls (FixtureLlm / injected labelled extraction; calls off or throwaway loopback config).

- **Typecheck** `pnpm typecheck` 3/3 exit 0. **Lint** clean on every touched file.
- **New/changed tests:** server `meetings-live-handoff.test.ts` (5: mid-drain final included + single drained announcement, empty end announces nothing and saves nothing, simultaneous ends extract once and converge, sequential retry replays, durable-view drain, durable empty) plus sender flush tests (4), store drained/closed-notice + last-out flush tests (2), CallPanel/TranscriptPanel/RightDrawer review-access tests (4). Three pre-existing TranscriptPanel fencing tests now `waitFor` the processMeeting call (assertions unchanged) because the End handler intentionally awaits the drain first.
- **Focused suites:** server meetings batch (`meetings-live-handoff`, `meetings-shared-transcript`, `meetings-live-recovery`, `meetings-phase3`) 38/38; web calls 239/239; store+panels 75/75.
- **Integrated transport proof** (`scripts/v2-baseline/phase3b/handoff/verify-handoff.mts`, artifacts `docs/benchmarks/v2/phase3b-handoff/integrated-{main,restart}.json`): real built server + real Colyseus clients + disposable Postgres, with a real process restart between phases. **22/22 main + 5/5 restart**: in-flight final included by the drain after a peer disconnect (exact fixture transcript saved), drained+closed announcements received, rejection leaves the milestone at 2026-11-15, approval applies 2026-11-22 seen by the second participant, outsider denied (404 meeting, 403 end), simultaneous ends converge (201+200, one meeting row), retry replays, empty end 400 with no row, gapped capture refuses `409 live_transcript_incomplete` with no meeting, then completes after restart (gap filled; transcript in serverSeq arrival order), restart retry of the first end replays the original.
- **Browser proof** (`scripts/v2-baseline/phase3b/handoff/browser-handoff.mjs`, result + 10 screenshots in `docs/benchmarks/v2/phase3b-handoff/`): **27/27 core checks, classification `handoff-pass-simulated-extraction`** (elapsed ~432s; end-click→post-response timing in the result). Two pages speak their lines; Maya emits one more final and clicks the bar End in the same instant (the flushed final is in the saved meeting); Arjun clicks his panel End while processing (both posts converge on one meeting); Arjun sees the ending notice during processing, then the saved notice + review button into the approvals drawer; Maya rejects the suggested 2026-12-05 date and approves the confirmed 2026-12-12 in the real drawer (both initially conflict-blocked); the record changes only on approval; Arjun's fresh Ask answers 2026-12-12 with citations (chip present; expansion click timed out this run under software-render load — it succeeded in an earlier run of this harness); outsider API read 404 and end denied. Two earlier partial runs (25/27, 26/27) are superseded: an ambiguous End-button locator in the harness, then the peer-notice poll starting after the processing window — both harness-side, fixed by `.last()` and a concurrent poll + wider injected delay.
- **Full suites:** shared **173/173**; web **434 passed / 4 skipped**. Full server suite in the sandbox default env: 637 passed / 14 skipped / 30 failed — every failure is a Postgres-gated suite hitting the unmigrated default DB (`relation ... does not exist`), i.e. wrong-target artifacts, not assertions. Rerun against the disposable DB (DATABASE_URL assembled in-process): 598 passed / 71 skipped, with 3 suite-level failures traced to a mangled inline password in that invocation; rerunning those suites plus `integration`/`askV2`/`liveTranscript` with a correctly assembled DSN (`run-server-suite.sh`): **26 passed / 4 skipped / 1 failed** — the one failure is the documented dummy-Supabase-key JWKS artifact in `integration.test.ts` (same class as 3B.2's seed/JWKS disposable-DB artifacts; `seed.test.ts` fails the same way). The two `integration.test.ts` failures seen in the default-env run reproduce identically against pristine HEAD `routes.ts` (verified by swapping HEAD back in), so they are pre-existing environment artifacts, not this change.

## Deviations / limits / remaining gaps

- **Bounds chosen:** client flush 2000ms; server drain poll 100ms / stable×2 / max 2000ms; duplicate-end slot wait 60s (past it the request proceeds and the atomic save still single-winners). A participant still mid-sentence when the drain bound elapses has their in-flight utterance cut — by design (bounded), and interim (non-final) speech is never saved.
- **Failed-end capture fencing:** a `drained` announcement fences senders for that session (existing 3B.2 semantics). If an end then fails incomplete, continuing capture in the same call requires leave + rejoin (which reopens the durable session); the preserved copy sits in the origin-bound recovery card for explicit review. Empty ends do not announce, so a quiet call is unaffected.
- **Recovered order:** a gap filled after later lines arrived is stored in serverSeq (arrival) order — first, third, second in the proof. Ordering by client sequence was not changed (3B.2 contract).
- **In-memory mode** keeps its documented limits (restart loses unsaved sessions); all durable guarantees are the Postgres path, proven above.
- **Pre-existing server-suite artifacts:** in the sandbox default env the Postgres-gated suites fail against the unmigrated default DB (30 `relation does not exist` failures; reproduced on pristine HEAD for the two `integration.test.ts` cases by swapping HEAD `routes.ts` back in), and against the disposable DB the only failures are the dummy-key JWKS/seed artifacts documented since 3B.2. The OfficeRoom teleport test flaked once under parallel load and passes in isolation. None of these touch the handoff code paths, which pass in the focused, integrated and browser proofs above.
- **Simulated boundaries:** speech (recognizer double / synthetic scoped segments), media (mock room, loopback LiveKit config never connected), browser extraction (injected labelled response, delayed). Real hosted two-person media, real browser speech recognition and live-model extraction quality remain unverified, as in 3B.1/3B.2.

## Files changed outside "Owns"

- `apps/web/src/ui/RightDrawer.tsx`, `apps/web/src/ui/ApprovalsPanel.tsx` + their tests: the approvals-drawer listener for the review-access event and the targeted-meeting resolution — justified as related review UI transport wiring in the brief's ownership; no other UI files touched.
- Everything else is inside the brief's owned scope (`apps/web/src/calls`, server `http` (routes only), adjacent tests, `scripts/v2-baseline/phase3b/handoff/**`, `docs/benchmarks/v2/phase3b-handoff/**`, this report). No shared contract, migration, dependency or service change; **no contract/migration request is needed** (the existing `call_session` drained/closed vocabulary and session views sufficed).

## Requests

None blocking. For the lead: (1) confirm the failed-end fencing note above (leave+rejoin to resume capture after an incomplete refusal) is acceptable product behaviour; (2) note the citation-chip expansion click is flaky under software rendering in the harness (claim + chip present; succeeded in one of three runs).

## How to verify

In a Docker Cloud sandbox checkout at this commit (`pnpm install --frozen-lockfile`):

```bash
pnpm typecheck
pnpm --filter @office/server exec vitest run src/http/meetings-live-handoff.test.ts src/http/meetings-shared-transcript.test.ts src/http/meetings-live-recovery.test.ts src/http/meetings-phase3.test.ts
pnpm --filter @office/web exec vitest run src/calls src/ui/panels.test.tsx
# Integrated: see scripts/v2-baseline/phase3b/handoff/README.md
#   (db-setup.sh phase3b3_handoff; build server; run-integrated.sh)
# Browser: node scripts/v2-baseline/phase3b/handoff/browser-handoff.mjs \
#   --out docs/benchmarks/v2/phase3b-handoff/browser-result.json \
#   --shots docs/benchmarks/v2/phase3b-handoff/screenshots
```

## Open questions

- None blocking. Hosted media + live extraction remain separate owner decisions (Phase 5 scope), untouched here.

---

## Lead-review correction addendum (commit after `94b5627`)

Accepted base: integrated 22+5 and the simulated browser 27/27 stand. Two consolidated corrections, within the same brief and ownership; no shared contract, migration, dependency or service change; no broad benchmark rerun (focused suites + the transport integrated proof only; browser harness not rerun — its generic flow is unchanged except the review-event detail, unit-proven below).

### 1. Drained no longer drops peer pending finals; unconfirmed delivery cannot silently save

- **Stop-capture separated from drain (sender):** `announceCaptionSession("drained")` now fences NEW sends and discards the open utterance but RETAINS pending finals (previously it cleared them like `closed`). Explicit capture restart for the same session (resume) lifts the fence, so a failed end no longer strands capture until rejoin.
- **Peer flush on drained (store):** the calls-store watcher stops the recognizer as before, then flushes the session's retained pending finals (identical resends, bounded by the same seam-able timeout). The recovery binding is captured before the wait; if delivery stays unconfirmed, the preserved copy — local finals plus unacked payload texts not yet echoed — is parked under that origin binding for explicit review. Nothing is auto-submitted.
- **Ender refusal (both End controls + last-out):** `drainCaptionsForEnd`'s `remaining` is no longer ignored. When > 0, nothing is posted: the bar shows `END_FLUSH_UNCONFIRMED_NOTICE` and stays in the call, the panel shows the same outcome with captions intact, and last-out parks the snapshot instead of posting. Pressing End again retries the flush (pending retained; server dedupes by segment id). Origin bindings were already captured before waits (panel binding moved explicitly before its drain await in this correction).
- **Server never-stabilised ⇒ incomplete:** if the drain bound elapses without two stable polls and the view is non-empty, both paths answer the existing distinct `409 live_transcript_incomplete` with safe counts and save nothing (replay still first; session stays active for a retry). Quiet sessions stabilise in ~200ms and are unaffected.
- **Residual (documented, needs a contract — see Requests):** a non-ending peer's final lost in transit AFTER its flush reported ready cannot happen (ready = acked = stored); a peer flush that stays unresolved parks a recovery copy but cannot stop the ender's save, so that one line can still miss the record while remaining recoverable. Only the sender knows its unacked set — hence the drain-acknowledgement proposal below.

### 2. Review action targets the saved meeting

- `openApprovalsDrawer` now carries a target: `{meetingId}` from whoever ended (bar/panel success), or `{sessionId}` from the peer button (store now records `endedSessionId` on `closed`). `RightDrawer` holds the target and passes it to `ApprovalsPanel`.
- The panel resolves the target through existing authorised reads only: `api.meeting(meetingId)`, or for a session id, `api.listPending()` + `api.meeting(id)` matching `clientRequestId === sessionId`. Resolved ⇒ that meeting's summary and ONLY its pending proposals render (even if a newer meeting exists); conflict blockers are still computed against ALL pending ids, and approve/reject remain server-checked. Resolving/unresolvable ⇒ explicit resolving/failed states ("not available here… Showing nothing instead of a different meeting") with a Show-all escape — never another meeting's proposals. Resolved with none waiting ⇒ "No proposed changes are waiting for this meeting." Receipt history stays global (ReceiptQuery has no meeting filter).
- Access checks unchanged: every read is the existing participant/workspace-filtered server path; an outsider's target resolves to the failed state (and the API reads themselves 404/403 as before).

### Focused evidence for the correction (sandbox only)

- Typecheck 3/3; lint clean on all touched files.
- New/updated tests: sender drained-retention/flush-after-drained/resume-unfence (3) + fenced-ack test updated; store peer-flush-on-drained, peer-drop parks recovery, last-out-unconfirmed posts nothing (3); CallPanel bar refusal and TranscriptPanel refusal (2); server durable + in-memory never-stabilised incomplete (2); ApprovalsPanel-target suite (5: older meeting by id with a newer present, session-id resolution, failed state hides everything, resolved-empty state, generic view unchanged). Suites: server meetings batch **40/40**, web calls + panels/approvals/target **262/262**.
- Integrated transport rerun on the corrected code (fresh disposable DB): **26/26 main + 5/5 restart** — new boardroom scenario proves a non-ending peer's final sent after the drained announcement lands inside the drain snapshot, and the peer receives `drained`. Artifacts refreshed in `docs/benchmarks/v2/phase3b-handoff/`.

### Requests (contract proposal — NOT implemented, per the no-shared-contract-change constraint)

Exact small proposal for a future approved package, if the lead wants the residual above closed:

1. New client→server office-room message `call_drain` (shared `net` contract, additive): `{ zoneId, sessionId, status: "ready" | "unresolved", pendingCount }`, Zod-validated like `call_admit`/`call_leave`; sent once per admitted participant after stop+flush settles (`ready` iff `remaining === 0`), and again on any retry.
2. Server: a live end records the admitted-participant set at end start, waits boundedly (e.g. the existing 2s) for `ready` from each (disconnect/leave counts as settled-by-departure only if that connection provably sent no final after its last ack... simplest: left = settled); all-ready ⇒ snapshot immediately (no stability inference); any `unresolved`/missing at the bound ⇒ existing `409 live_transcript_incomplete` with safe counts (kept/overflow/gaps + unresolved participants count). The stability poll remains as a backstop.
3. `PROTOCOL_VERSION` bump handled per shared-contract rules; old clients simply never send `call_drain`, so their ends fall back to today's stability path (documented degradation, no silent change).

Until/unless that lands, the implemented client refusal + peer flush/park + server never-stabilised refusal bound the loss to the single documented residual.
