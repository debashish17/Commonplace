# V2-3B.3 automatic handoff review

Partial through 54e234d. The saved integration results cover 26 main and five restart checks. They include a delayed peer final, concurrent ends converging on one meeting, approval, restricted access and gap recovery. The browser demonstration used simulated speech, media and extraction. The report records an intermittent citation expansion timeout.

Accepted the meeting-specific review drawer and local recovery changes. The latest correction captures the original session's words before waiting, retains failed sends, and checks acknowledgements against pending identities. The report records 266 focused web checks. The integrated results predate the last browser-side correction.

## Decision needed

The server cannot distinguish a quiet participant from one whose last caption never arrived. A local recovery copy cannot prevent a different participant from saving an incomplete meeting. The repository requires approval for a shared message change.

Request an additive end-of-meeting acknowledgement from each admitted connection, scoped to the session and end attempt. Stop new capture, wait for outstanding finals, and send ready or unresolved without speech text. A failed, missing or stale confirmation must never count as ready. Bound the wait and use explicit incomplete recovery. Preserve the same session key on retries. Reject replies from unrelated connections and demonstrate that an unconfirmed last line prevents a silent partial save. No new service or phase is needed.
