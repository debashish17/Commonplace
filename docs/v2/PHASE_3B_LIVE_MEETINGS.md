# V2-3B — From a live call to approved memory

**13 December 2026 · planned.** The owner wants real meetings inside Commonplace to supply transcripts automatically. No copy or paste is required. Phase 4 profiling proceeds independently. V2-3B needs separate implementation approval. Keep the existing LiveKit decision in ARCHITECTURE §12.9 unless the owner changes it.

## What participants experience

1. Enter a meeting room and see **Join call**, microphone and camera choices, the participant list and the transcription state. Allow listen-only access. Explain who can read the transcript and where audio is processed before capturing speech.
2. Start transcription with participant consent. Show a persistent indicator, live speaker labels, pause and stop controls. A late participant must see the same notice. Pause capture until consent is established. Leaving the room stops that person's capture.
3. **Leave** exits for one participant. **End meeting** closes the shared session for everyone when invoked by an authorised host. Show processing progress and then a link to the review drawer. Handle a dropped host connection without losing the session.
4. Review proposed decisions, tasks and commitments with the speaker and verbatim excerpt. Flag uncertain names, dates and transcription gaps. Only a human approval changes records. Ask can then cite the approved record and its meeting evidence within access permissions.

## Kit decision

The client and server already use LiveKit. The call panel, room token flow, browser recognition, caption transport and end-meeting submission exist. The current end action posts the ending browser's local collection of final segments. Late joins, reconnects and simultaneous end requests make this an unreliable source for a complete meeting. A real two-speaker call remains unverified.

| Option | Benefit | Trade-off |
| --- | --- | --- |
| LiveKit Cloud with a server transcription worker, recommended | Reuse call UI and process each consenting participant's audio track independently of their browser | Requires hosted configuration, worker capacity and a decision on speech processing costs and data handling |
| LiveKit with existing browser recognition | Fastest way to try the current implementation | Browser support varies and recognition may send audio to a browser vendor. A missing speaker must be disclosed |
| Self-hosted LiveKit with a transcription worker | Control over where media is routed | Team operates media networking, scaling and worker recovery. Speech processing still needs its own deployment or provider |

Hosting and speech provider remain proposals. Before enabling services, agree on expected monthly participant minutes, supported languages, transcription accuracy on realistic names and dates, data region, retention and spending ceiling. Do not assume existing model or Docker credits cover media or transcription. No raw audio recording by default.

## Delivery and acceptance

Use the [one-office concurrency plan](ONE_OFFICE_100.md) for simultaneous meetings, session identity, project links and approval races. One project's meetings retain separate source records.

- **3B.1 · Call pilot.** Rehearse existing room-scoped join, audio, mute, screen sharing and leave in two browsers. Check microphone denial, missing credentials, room isolation and participant consent. Retain fixture and paste paths. Do not enable capture silently.
- **3B.2 · Shared transcript.** Assign a server-issued meeting session ID scoped to workspace and room. Authenticate speakers by participant identity and track. Store ordered final segments once per session and segment ID. Keep interim captions separate. Use real offsets when available. Clearly mark gaps or unknown speakers. Prevent cross-room and previous-session carryover. Enforce transcript visibility and deletion across evidence and search. Obtain approval for any contract, migration or service changes first.
- **3B.3 · Automatic handoff.** Drain pending final segments with a bounded wait. Use the same server-issued session key on retries and concurrent end requests. Reuse the Phase 3 meeting service, approval, audit and indexing paths. Never submit an empty meeting. Recover from partial capture with an explicit review warning. Rejoining or retrying must not create duplicate proposals.
- **Proof.** Two people speak in a real room. One suggests a deadline and the other confirms a different date. Verify speaker attribution, exactly one saved meeting, no autonomous change, explicit rejection of the suggestion, approval of the confirmed date and a fresh cited answer for a second authorised user. Repeat with a reconnect and a simultaneous end. Show that an unauthorised viewer cannot read the transcript or its excerpts. Record join delay, speech-to-caption delay, end-to-review delay and cost for the measured duration. Document failures separately. Synthetic text alone cannot close this checkpoint.

References include [LiveKit hosting](https://docs.livekit.io/transport/self-hosting/), [speech-to-text options](https://docs.livekit.io/agents/models/stt/) and [browser speech recognition limitations](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition).
