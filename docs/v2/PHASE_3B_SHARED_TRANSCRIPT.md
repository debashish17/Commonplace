# V2-3B.2 shared transcript for a live meeting

Owner approved continuing into 3B.2 on December 15. Read AGENTS.md, START_HERE.md, PHASE_3B_LIVE_MEETINGS.md, ONE_OFFICE_100.md, CLOUD_WORKFLOW.md, architecture §12.5 and §12.9, PHASE_3-MEETINGS.md and the live-end, live-recovery, caption-delivery and camera-visibility reviews under docs/reports/v2.

## First delivery

When one participant disconnects and returns, another participant must be able to end the meeting with both speakers' earlier and later words intact. Use the existing server-issued live key, one office process and existing save path. Replace the active callable-zone-only buffer with an ordered, bounded session transcript scoped to workspace, zone and logical session. Retain authenticated server user identity across socket changes, display name, server order and timestamps. Keep interims out. Preserve genuine repeated utterances. Do not infer unique IDs from equal text or timestamps. Keep drained sessions immutable during room reuse. Release data on close, expiry and eviction. Keep non-call, fixture and paste behavior intact.

Eliminate silent truncation at the 500-line boundary. Bound memory and final submission size, and use existing user-visible recovery on incomplete capture, without silently submitting a partial transcript, losing kept lines or attaching them to another meeting. Inspect existing recovery semantics first. Do not misrepresent missing data as complete. If a new error contract is needed, report that specific gap and deliver the independent work.

Own apps/server/src/calls/**, the caption and call-session portions of apps/server/src/room/office.room.ts and apps/server/src/http/routes.ts, directly adjacent tests, docs/benchmarks/v2/phase3b-shared-transcript/** and docs/reports/v2/PHASE_3B-SHARED-TRANSCRIPT.md. No shared contract, migration, dependency or service changes. Do not add a parallel persistence system. The current caption payload lacks a session ID, track and stable segment ID. Explicitly scope guarantees to what the server can know. Report one consolidated proposed contract and persistence change for replay, delayed packets, restart safety, visibility and deletion. No claims of durable or exactly-once delivery yet.

## Verification and stopping point

Exercise two authenticated speakers, reconnect and end from the other participant, room reuse while an old save is pending, isolation and overflow. Check the actual saved transcript and retained speaker order using synthetic input, existing fixture extraction and isolated Postgres where available. Keep checks focused and preserve previous tests. Record real versus simulated evidence and remaining limits. Only use existing Docker Cloud sbx_001m8gx71gkcpwdnhzr24mn3ezg for tests, builds, databases, browsers and heavy work. No hosted LiveKit, provider evaluation, keys, new machines or public deployment. Clean up own processes. Commit scoped work and report, then stop for lead review. No 3B.3 or Phase 5.
