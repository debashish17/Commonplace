# Phase 4 — measured performance

Owner approved starting Phase 4 on 13 December 2026 after the G3 review,
with formal acceptance still open. Read START_HERE.md, V2-0A measurements,
ARCHITECTURE.md 12.1–12.2, DESIGN_SPEC.md sections 2/5/7/9 and master Phase 4.
Parent V2-4A initially owns benchmark tools/reports only. Profiling must identify
the exact product files for each separately assigned optimisation.

**Owner scope, 13 December 2026.** Optimise one office for up to 100 people
total, including everyone in concurrent meetings. Follow the [combined
workload and save criteria](ONE_OFFICE_100.md) for 4A.2 and 4A.3. Keep the
current process and database architecture. Defer multi-office scaling.

### 4A.1 — repeatable measurement harness

Build on baseline tooling under `scripts/v2-baseline/` or another explicitly
allocated benchmark path. Define hardware, renderer, browser, viewport, network,
warm-up, duration and dataset. Simulate 10/25/50/100 clients; report CPU/memory,
bandwidth, tick/update delay and failures. Measure frame-time distributions,
asset transfer/loading and AI stage latency/cost. No unsupported 100-user claim.
Pass: repeated scenario gives interpretable results with artifacts; missing GPU
or network capabilities are explicit. Use existing dependencies unless approved.

### 4A.2 — one bottleneck per assigned optimisation

Needs 4A.1 and a lead-approved task naming exact product files and regression
tests. Choose the measured largest actionable bottleneck, such as query volume,
asset loading or update frequency. Preserve authority, collisions and aesthetics.
Pass: same-scenario before/after improvement with no correctness regression.
Repeat only through another assigned task; do not implement a technology checklist.

### 4A.3 — recovery and V2-G4

Test disconnect, reconnect window, restart/rejoin and degraded network separately.
Exercise indexing under multiplayer load; inspect limits rather than relaxing
them to improve metrics. Run relevant regression/e2e/visual checks and publish
maximum sustainable load with conditions. Pass: every claimed improvement has
reproducible data and remaining failures are documented. Stop at V2-G4.
