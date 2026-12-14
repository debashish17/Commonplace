# V2-3B.1 — recover the second speaker's confirmation

The owner requested the next step on 14 December. Read AGENTS.md, START_HERE.md, CLOUD_WORKFLOW.md, PHASE_3B_LIVE_MEETINGS.md, PHASE_3B_SPOKEN_WORKFLOW.md, architecture §12.9 and the spoken and track-capture delivery and review reports. Stay in 3B.1. Own apps/web/src/calls/** and its focused tests, scripts/v2-baseline/phase3b/spoken/**, docs/benchmarks/v2/phase3b-second-speaker/** and docs/reports/v2/PHASE_3B-SECOND-SPEAKER.md. Preserve all earlier evidence and existing test assertions.

## Product goal

Find and correct the first demonstrated failure that lost Arjun's spoken December 12 confirmation. Both speakers must retain their own final words and identities. No promoting interim words to finals, fabricated text, special-casing names or dates, or silent capture. Keep explicit consent, track binding, immediate mute fencing, stop, room changes and existing saves safe.

## Work in order

1. Reproduce with the same synthetic Arjun clip and timing as the failed demonstration. Check for leading silence, capture timing, recognizer termination, track changes and errors. Compare a raw Chrome microphone track against the installed LiveKit SDK's local microphone track using the app recognizer in separate controlled runs. Reuse the previous synthetic audio path, with browser speech recognition on synthetic inputs only. Include Maya as a control. Avoid a full scene during isolation. A locally created track does not demonstrate publication.
2. Trace per-speaker event counts from recognizer start, interim, final, end and error through send, server receipt, peer receipt and saved lines. Use monotonic counters and relative timing in the harness, not the rolling DOM list. Log no audio, transcript text, keys or tokens. The mute control must occur only while muted. If needed use a local WebRTC loopback or existing test adapter, reporting the exact boundary. Use the real application server's session admission, live key and buffered save with isolated test configuration wherever possible. Avoid editing production server or wire contracts.
3. Fix the demonstrated cause, then show the same scenario before and after. If the issue is harness timing, fix the harness and disclose it. If native speech is unreliable, make capture gaps visible and actionable in the call UI without weakening consent. Do not tune to individual test phrases. Keep normal rendering enabled in any integrated browser run. Record unresolved issues separately.

## Limits

Use the existing Docker Cloud sandbox only, isolated checkout and ports. Prior LiveKit pilot consumed its whole time allowance. No additional hosted LiveKit connections, paid model calls, credentials, private data, new services, dependencies or accounts in this assignment. Implement an aggregate elapsed/participant limit across retries before future hosted runs. Do not reset usage per attempt. Complete independent diagnosis even without hosted access. No physical microphone. Use bounded runs, no endless retries. Run relevant cloud checks and capture safe visual proof for UI changes. Report real versus simulated results and any remaining gap to hosted two-person acceptance. Commit scoped work, clean up own processes, stop for lead review. No 3B.2 or Phase 5.
