# Phase 4A.3 lead review of 9b3fb9d

Status remains partial. The recorded cloud probe passed 23 checks with synthetic speech. Postgres returned the same meeting after restart and an unknown live key returned 409 with no meeting ID. The restart probe checks HTTP, leaving the browser recovery path unverified. I reviewed source and saved evidence without repeating the run. The delivery report records two outstanding server suite failures.

## High priority — recovered speech can be lost or filed under another room

In apps/web/src/calls/store.ts cancelCall starts an asynchronous last-person-out save and preserves only a string on rejection. CallPanel.tsx renders nothing while idle. In captions/TranscriptPanel.tsx the next mounted panel consumes the string and submits paste using its current zoneId. Walk from A to B while A's save is pending and B can display A's speech. Submission still takes a click. An existing paste draft causes the recovery to be consumed without display. Collapsing the panel destroys component state, and captions/store.ts clears the global slot on ordinary caption cleanup.

Keep the server protection. Complete the user-facing recovery under PHASE_4_ROOM_RECOVERY.md before accepting this path. The separate session notification and late-caption contract requests remain open. No phase change.
