# One office with up to 100 people

Owner direction, 13 December 2026. Count each person once, including people in calls. This is a performance target. Do not change admission behaviour or eject users as part of profiling. Keep one authoritative office process, LiveKit rooms, Postgres and the existing indexing worker. Defer multi-office infrastructure, pods and service decomposition.

## What to build first

1. Give every call a server-issued session ID independent of the physical zone and project. Scope the active session to workspace and zone. One room can be reused by successive sessions. Require authorised membership, consent and an active session for each segment. Route media and captions only within the current meeting. Reject late packets from an earlier session.
2. Use that ID to deduplicate saves. Persist final segments with a unique session, speaker track and sequence, retaining authenticated speaker, original timing and deterministic order. Never merge meetings by project name. Preserve final segments through reconnects and server restarts. Treat interim text as temporary. Distinguish leaving from ending for everyone.
3. Close the session once using a conditional state transition. Drain late final segments for a bounded interval and mark incomplete capture. Claim extraction work with a recoverable lease. Run inference outside locks with bounded concurrency so simultaneous endings cannot stall movement. Use the session ID as the meeting request key. Reuse the existing transactional save for one meeting, proposals and indexing jobs. Save validated project links in that transaction before indexing can observe the meeting. Fence retries so there is one published result even if a worker crashes after an external call. Expose processing, retry and completed states to all authorised participants.
4. Link meetings to projects through entity_links. Prefer explicit project selection or validated booking context. Confirm ambiguous references before linking. Support several meetings per project and multiple confirmed projects per meeting. Filter evidence by authorised project and meeting access before retrieval. Cite the meeting, speaker and excerpt separately. Keep each source in history even when identical wording is collapsed in an answer. A project link alone must never grant transcript access.
5. Capture the target revision when reading the source used to generate a proposal. Recheck on save and approval. Lock only affected records, in consistent order. Reject stale writes and show the approved value beside the conflicting proposal. With competing proposals already flagged, block until resolved. Two approvals that race must never silently overwrite one another. Preserve both meeting records and an audit trail. Handle overlapping creates separately because a new task has no existing target revision. Flag likely duplicates for human review without discarding independent sources.

## Combined workload

The splits below are proposed test cases. Use real callable rooms and reachable positions. Keep one person per office connection. Test the media path explicitly and label simulated caption traffic separately.

| Scenario | Outside calls | Concurrent calls | What to observe |
| --- | ---: | --- | --- |
| Office baseline | 100 | None | Idle, walking, clustered avatars and frequent zone crossings |
| Typical mix | 60 | 4 × 10 | Movement and captions while one room shares a screen |
| Larger meetings | 20 | 4 × 20 | Audio, visible video subscriptions, active speakers and muted participants |
| Meeting turnover | 50 | 5 × 10 | Simultaneous endings, room reuse and new joins |
| Full participation | 0 | 5 × 20 | Media load and simultaneous saves, subject to room capacity and provider quotas |

Never represent a simulated workload as 100 real media connections. Check available credits, connections including agents, subscriptions and bandwidth before a live run. Start with smaller real calls. Cap visible video subscriptions, pause hidden video and measure audio quality independently. Avoid sending media through the office simulation.

## Race and retrieval proof

Run two simultaneous meetings about the same project in different rooms and a third unrelated meeting. Give each a unique sentence. End the first two at once and retry each submission from two clients. Interrupt a worker, reconnect a participant and reuse one room. Verify one meeting per session, no missing or duplicated final segments, no crossed speakers or evidence, and no duplicate proposals or index publication. Race two updates to the same milestone and separately approve unrelated tasks. Verify that confirmed values, rejected proposals and statements remain distinct. Ask for both meeting histories, their disagreements and the current approved deadline as another authorised user. Check a restricted user's results and citations for leakage.

## Performance decisions

Measure actual socket payload by type before changing replication. Count zone events without emitting per-message warnings. Keep the 20 Hz authoritative movement and local acknowledgement path intact. Compare redundant event elimination, batching and remote avatar interpolation only when a measured cause justifies them. Check rendering with 100 visible avatars as well as dispersed users. Separate frame time, animation work, draw calls and loading from server cost.

Use Docker Cloud for the server, Postgres, load generation and browser automation. Separate the load generator from the server for capacity claims. Record network conditions, machine size, database and renderer. Repeat matched runs with warm-up and at least 15 minutes steady load for sustained claims. Measure movement p95/p99, tick overruns, bytes per client, CPU, memory trend, disconnects, audio loss, join delay, caption lag, end-to-review latency, queue depth and time to searchable evidence. Compare the same hardware before and after. Require zero cross-meeting disclosure, duplicate publication, lost approved writes or silent overwrites. Do not pass the combined gate on a short loopback run.

Implementation involving shared contracts, database migrations or product files still follows the project ownership rules. The first independent work is measurement. Live session persistence and approval races need explicit implementation scope before changes.
