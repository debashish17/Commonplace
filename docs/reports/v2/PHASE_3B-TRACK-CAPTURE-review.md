# LiveKit microphone and consent review — 14 December 2026

Status is partial. Accept the local controls and track-binding changes in 78cbe1f for development. Mute stops recognition before the asynchronous microphone change. Old room completions cannot update the current room. Initial recognition and restarts pass the published microphone track.

The original browser check accepted any Chrome version. The lead fix rejects Chromium versions before 135, which predate the audioTrack argument. A regression checks that Chrome 134 cannot construct or start an engine. User-agent checks cannot prove support in every browser fork.

Docker Cloud verification after the fix passed 137 tests in 14 call suites, web typecheck and scoped lint. Ember reported three passing calls e2e checks on the preceding revision. The two-context UI used a simulated room and recognizer, and its final reporter log was lost. Chrome 156 rejecting a stopped track proves argument handling only.

Before full acceptance, exercise two real participants through the application with consent and verify the spoken words, speaker labels, mute, screen sharing, one saved meeting, approval and the second participant's cited answer. Room-wide consent and session isolation remain separate. No live provider test or Phase 3B.2 work was started during review.
