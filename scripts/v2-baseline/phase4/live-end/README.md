# Phase 4 live-end probe

Verification tool for `docs/v2/PHASE_4_LIVE_END.md` (base commit 91d2ea3).
No product files are changed by the probe; it may write transient
artifacts only where `--out` says. Everything runs in the Docker Cloud
sandbox on isolated ports against a disposable migrated Postgres DB.

| File | Purpose |
|---|---|
| `probe.mjs` | Two real Chromium product pages (Maya, Arjun) with the in-page MockRoom against a built server with dummy LiveKit credentials: concurrent ends + lost-after-commit retry, partial-client fidelity vs server-buffered finals, leave-vs-last-out, independent same-zone meeting, non-empty Acme proposal set, held-post room-reuse snapshot, indexing + Ask V2 history, and the server-restart in-memory limits. |

Run order in the sandbox (from the repo root of the disposable checkout):

```bash
bash scripts/v2-baseline/phase4/recovery/db-setup.sh phase4_recovery_liveend
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/phase4_recovery_liveend \
  node scripts/v2-baseline/phase4/live-end/probe.mjs \
    --server-port 2867 --web-port 2873 --commit <sha> \
    --out docs/benchmarks/v2/phase4-live-end/probe.json
bash scripts/v2-baseline/phase4/recovery/db-teardown.sh phase4_recovery_liveend
```

Honest labels: media is the MockRoom over dummy LiveKit credentials (no
LiveKit spend, no real media); captions are synthetic segments over the
real office-room caption transport; extraction is the deterministic
FixtureLlm (arbitrary transcripts extract 0 proposals — proven against
the explicit fixture in the unit/HTTP tests). Keys, tokens and full
transcripts never enter the artifact.
