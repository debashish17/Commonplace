# LiveKit pilot, 13 December 2026

**Partial.** Run `node scripts/livekit-pilot.mjs` from the repository root with Node 22 and installed workspace dependencies. The script reads the root .env.local for LiveKit and uses Meta only when the configured model is muse-ember-1.1. It keeps development authentication and in-memory data on 127.0.0.1. Open http://127.0.0.1:5194/ and check http://127.0.0.1:2594/health. Restarting clears demo changes. Keep this development stack private. Use synthetic input or consenting participants only. The current client can activate microphone and recognition on room entry. Browser speech recognition can use an external service.

## Evidence

- LiveKit authenticated a read-only room list request. The pilot returned calls on and Meta enabled. Both listeners were verified on loopback. The existing Docker demo was left unchanged.
- Two isolated Docker Chromium sessions connected with the Commonplace live room adapter and short-lived, room-specific grants. Both published synthetic microphone media and played a remote audio track, then left. This bypassed avatar admission and did not require storing the project secret in Docker.
- The existing browser recognizer timed out in Docker Chromium. Installed Chrome reported no speech on the default input test. In a separate Chrome probe, explicitly passing the published LiveKit microphone track to speech recognition produced a final result with the correct synthetic date, November 22nd 2026. Two connected clients also played remote audio in this run.
- A separate synthetic two-speaker segment list passed through the existing endMeeting handler and live Ember extraction. The in-memory API stored an evidence-backed milestone decision. After approval as Maya, Arjun received the updated 2026-11-22 date with an evidence field in Ask.
- Changed-file ESLint passed. No full suite, physical microphone, camera or screen sharing verification in this pilot.

## Remaining work

The track probe did not change the product recognizer. Before live signoff, wire the published track into capture on supported browsers, handle mute and consent, disclose recognition failures and verify shared, replay-safe finalization. Exercise the complete spoken-to-approval path in the office UI with two participants. Keep the original demo available.
