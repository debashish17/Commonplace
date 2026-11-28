# V2-1A–1D consolidated completion (V2-G1)

Work package / gate: V2-1A–1D (Phase 1; **V2-G1 review pending**)

Status: implemented; acceptance split — in-memory/suite proof green,
live-DB acceptance blocked.

## Done

- 1A: shared V2 schemas, slots gated off, conference snapshot frozen.
- 1B: actual-before audits, stale conflicts, snapshots + gaps.
- 1C: authorised documents/links/stores + structured/FTS retrieval.
- 1D: durable jobs + worker, fake embedder, hybrid RRF + budget.
- Completion pass: store/FTS correctness (source fence, tombstones,
  link endpoints), worker actually indexes, revisions plumbed end to
  end (expected persisted, snapshots/jobs post-apply, audit revision).

## Evidence

- Full server suite 59 files, 322 passed + 40 skipped; `tsc` 0;
  `eslint src` 0. Focused completion suites green (see
  `v2/PHASE_1-completion.md`).

## Deviations

- None beyond scope: Postgres/Fake-embed lines unvalidated live.

## Files outside Owns

None.

## Requests

- Docker/SQL for live gates; provider + spend; quality freeze;
  Phase 2 approval. No new dependency in this pass.

## How to verify

`pnpm --filter @office/server test`; see counts above.

Next: **V2-G1 owner review**. Phase 2 not started.
