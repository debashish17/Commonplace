# Review of 2c7ac59 — live meeting saves

**Accept duplicate prevention and immediate room reuse within the tested window. G4 remains open.** Reviewed the committed two-browser probe, database evidence and product code. The run used synthetic captions, mock media and real app controls, HTTP, indexing and Postgres. All 23 probe checks passed.

- The server created a meeting before its response was dropped. Both later attempts returned the same ID. Separate concurrent ends returned the same four proposal IDs. The database contained six intended meetings.
- The previous room's delayed save kept both speakers' markers and the next session saved its own words. This is bounded to three closing snapshots per zone for ten minutes.
- The restart check for an already saved meeting passed. A different check named pre_restart_session_forgotten_no_substitution recorded HTTP 201 for an unknown session with browser-supplied text. It proves isolation from the new session, not completeness of the old meeting. Reject unverified live saves without discarding the user's recoverable text.
- Clients that stay connected when someone ends a call do not receive a shared close signal. A zone-level active check cannot distinguish late speech from a previous session after a successor starts. Request an additive session identity on caption messages and explicit close notification before treating this as solved.
- The server suite still has two failed tests, 15 skips and three failing files. No claim of complete live transcription or production readiness.
