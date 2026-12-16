# Phase 4A.3 — Recovery and combined workload (verification task)

Work package / gate: V2-4A.3 (docs/v2/PHASE_4_RECOVERY.md), stopping for lead review; **V2-G4 not claimed**
Status: partial — all assigned verification ran; two real product gaps and one pre-existing test failure found (below). No product code changed.
Prerequisite: 924f799 (4A.2 float32 wire change at 33908ad, under review). Parent: V2-4A.

## Done

**1. Pre-change browser SDK vs new server (real Chromium, 2 contexts).**
Lightweight transport probe (`browser-transport.mjs`, 10/10 checks, 41 s): two Chromium contexts loaded a harness page through the product Vite pipeline (same `@colyseus/sdk` bundle path as the web app; `apps/web` is byte-unchanged by 4A.2 — `git diff afeef8e..33908ad -- apps/web` is empty, so this is the pre-change SDK) against the new server build. Reflected-schema decode proven bit-exact: received `height` equals `Math.fround(sent)` for both identities (1.68→1.6799999475479126, 1.83→1.8300000429153442); self and peer decode identical x/z; both directions move (peer displacement 5.88 m / 1.15 m, 40/40 seqs acked via `lastSeq`); drop+resume inside 20 s kept the session; reconnect after expiry failed ("reconnection token invalid or expired") then fresh join worked; server restart + fresh rejoin + movement worked.
Original `e2e/multiplayer.spec.ts` attempted **once**, bounded: failed after 12.9 min on the 300 s `__officeReady` bound under SwiftShader (same limit as 4A.2's two attempts; spec's own comment records ~222 s for page two on 4 vCPUs). Inconclusive about the product transport, which the probe above proves; not rerun, per brief. Log preserved separately.
DB checks rerun on a fresh disposable database with all 13 migrations (see Evidence): the 22 schema-missing failures from the 4A.2 review are gone.

**2. Combined workload, one office capped at 100 people (Postgres-backed).**
100 real SDK clients joined one office (join p50 147 ms), placed 20 per zone in meeting_a/acme_room/project_room/meeting_b/boardroom (dev `teleport_admin` to the proven-walkable room entries), 20 moving at 20 Hz (ack p50 32 ms / p95 58 ms over 10 s, 0 errors/leaves; server RSS peak 162.8 MB). While movement continued: concurrent submissions for the same project (fixture in acme_room + fixture in project_room + arbitrary transcript in meeting_a, plus an independent fourth), duplicate end-submissions with the same key sent concurrently (both 200, winner's meeting, proposals stay exactly 4 — no double application), contested approvals (concurrent double-approve of one milestone change → exactly one 200 + one 409, audit shows exactly one approve row; stale pre-approval captured revision → 409 `stale_conflict`; unrelated task approval applied once, replay 409; reject then replay 409; milestone ends at the single applied 2026-11-22). Indexing completed for all 4 meetings (467–1090 ms submission→done; evidence chunks 12/12/12/3; marker sentence present only in its own meeting's chunks). Second user's Ask answered fresh records (legacy `/ask`: applied date present; `/ask/v2`: kind `answer`, 1 claim, 73 ms); non-member (dev:Zoe) got 404 with no record leak; no cross-meeting source leakage.
Separate phases after steady load: simulated degradation (mover send-pause 6 s; idle client kept receiving 120 patches, acks resumed — labelled simulated, loopback was not degraded), disconnect/resume 10/10 same session, expired reconnect failed then fresh join, server process killed and restarted on the same DB → 100 fresh rejoins (5.8 s), meeting + approval persisted, movement acks resumed (p50 27 ms).
Verdict: **35 pass / 0 fail / 2 gap / 1 observed**, 70 s total (`combined.json`).

Simulated vs real, honestly: movement/joins/HTTP/approvals/indexing/Ask are the real product paths; extraction is the deterministic FixtureLlm (explicit acme-sync fixture only); all caption/transcript traffic is synthetic submissions — **zero LiveKit/media connections**; degradation is a client send-pause, not network impairment. Not a sustained claim: loopback in one 4-vCPU sandbox with load generator co-resident, ~70 s run — the 15-minute/WAN conditions in `ONE_OFFICE_100.md` remain unproven.

## Defects and gaps (exact cause + smallest product fix; none applied here)

1. **Meetings submitted through the product API get no project link.** `POST /meetings` → `saveMeetingWithChanges` writes meeting + indexing job + proposals in one transaction but never an `entity_links` row, and `addLink` has no product caller (only tests/runners). Verified live: 0 links for all 4 submitted meetings (incl. project_room). Ask V2's explicit-link attribution therefore cannot scope a submitted meeting to its project. Not worked around (probe seeds nothing after submission). *Smallest fix:* in the same transaction, insert the validated link when context is explicit (zone→`ROOM_RECORDS` mapping and/or booking's project), `confidence: "explicit"`, `source: "validated-context"` — lead to confirm the multi-meeting/multi-project semantics first.
2. **Live end-meeting does not propagate an idempotency key.** `apps/web/src/calls/captions/endMeeting.ts` posts `{zoneId, transcript}` with no `idempotencyKey` (schema supports it; server replay/single-winner proven above). A double-click or retry of a real call ending creates a duplicate meeting + proposal set. *Smallest fix:* web-owned: mint one key per call session at call start, reuse across retries of that ending, clear for the next call (paste panel already keeps a key per attempt).
3. **Pre-existing Postgres test failure on a correct schema.** `postgres.test.ts` "rejects approving a change with no matching target" expects `NotFoundError`, gets `ApprovalBlockedError`: `PostgresRepo.approveChange` runs `approvalBlockers()` before the target check, and blockers flag the null-target update. *Smallest fix:* decide one error semantics and align ordering + expectation, regression-tested on both repos.
4. **Observed:** legacy `/ask` answers fresh records but returns `sourceIds: []` and does not cite the newly submitted meetings (decisions question). V2 path cites via indexed evidence. Lead may deprioritise legacy; noted for completeness. Also observed once in the server log at 100 joins: `@colyseus/schema buffer overflow` (initial state >32 KB default buffer) — joins still succeeded 100/100; product decision whether to raise `Encoder.BUFFER_SIZE`.
5. Full-app two-browser spec remains unverified on SwiftShader (timeout above); the transport-level browser proof passed. Arbitrary-transcript extraction under FixtureLlm yields 0 proposals by design (no provider calls in this task) — contested-approval proof therefore uses the fixture's real proposals.

## Evidence

All in Docker Cloud sandbox `sbx_001m8gx71gkcpwdnhzr24mn3ezg` only, isolated checkout of 924f799 (archive transfer, no local builds/tests/browser/DB work), isolated ports (server 2767/2768), fresh disposable DB `phase4_recovery_db` (13 migrations + demo seed, dropped after; demo containers verified healthy). No secrets in artifacts (grep-checked); no paid/provider calls; no Bedrock, deployments, new services or dependencies.

- DB setup: `docs/benchmarks/v2/phase4-recovery/db-setup.log` (13 migrations applied, seed verified).
- DB checks: full server suite vs migrated DB — 562 passed / 2 failed / 15 skipped (87 files, 135.78 s); failures classified in `db-checks.txt` (1 pre-existing ordering failure above; 2 auth.users-FK artifacts of the plain isolated DB vs the separate Supabase Auth server).
- Combined workload: `combined.json` + `combined.log` (35/0/2/1, 69.7 s; indexed latencies k1 1090/k2 663/k3 663/k4 467 ms; verdict + DB counts + audit inside).
- Browser transport: `browser-transport.json` + `browser-transport.log` (10/10, 41 s; float32 bit-exact values inside).
- Full spec attempt (once): `multiplayer-spec.log` (12.9 min, `__officeReady` 300 s timeout).
- Probes: `scripts/v2-baseline/phase4/recovery/` (README has rerun commands).

## Deviations

- Combined run is short (70 s) and loopback-only, clients held in one probe process — functional/recovery evidence, not the sustained capacity claim. Placement used dev teleport to room entries (labelled); zone membership verified from server state.
- Two probe-only harness iterations were needed (SDK bare-specifier imports → solved by serving the harness through the product Vite pipeline as a transient file in the disposable checkout, removed on exit; invalid custom look colour → preset colour). No product file was changed or committed for this.
- `db-checks.txt` is the captured vitest tail summary; the full suite log was not retained (rerun command recorded).

Files changed outside "Owns": none committed. (Transient harness files existed only inside the disposable sandbox checkout and were removed; the checkout and DB were deleted, demo untouched.)
Requests: lead decisions on (1) entity-link creation point/semantics, (2) web end-meeting key, (3) approve-ordering fix, (4) schema BUFFER_SIZE. 
How to verify: see `scripts/v2-baseline/phase4/recovery/README.md` run order (db-setup → server test → both probes → db-teardown) in the sandbox.
Open questions: none blocking this verification task; G4 acceptance is the lead's.
Next: stop here for lead review at G4. No phase advancement, no product fixes started.
