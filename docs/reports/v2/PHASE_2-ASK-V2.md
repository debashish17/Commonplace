# Ask V2 useful end to end — 2026-12-02

Work package / gate: AI focus slice (supersedes strict phase ordering; gates still open)
Status: passed for integrated review — a coherent V2 flow through the existing panel/API with real corpus evidence. Phase 1/2 release gates remain open; no Phase 3.

## What works now (try it)

With the server booted as `V2_ENABLED=1` (e2e stack and any `pnpm dev` with the flag), the Ask panel answers through `POST /ask/v2`:
- Multi-project status, owners, dates and counts from structured records (not just Acme): "What's the status of the Acme Payments Integration project?" → `Acme Payments Integration Go-live is 2026-11-22` with a current-milestone citation.
- Owners: `Who owns the open work on <project>?` → per-task `"<title>" is owned by <owner>`.
- History: "What changed for X since last month?" → `<milestone> changed: <before> became <after>` with an approved change citation; the response carries the explicit interval (previous CALENDAR month) and coverage gaps where known.
- Approval provenance + follow-ups: "Who approved that change?" resolves through server-side references (re-read each turn; TTL 15 min; process-local so a restart forces clarification instead of guessing).
- Pending vs approved vs rejected are distinguished by authority labels; a pending proposal is mentioned only as pending.
- Ambiguity: "What is the status of Acme?" clarifies with only visible candidates instead of guessing; topics with no workspace data (CEO, revenue, private notes) abstain; cross-workspace names never resolve (no disclosure).
- UI: the existing Ask panel renders V2 claims with per-claim citations (authority, approver, meeting, excerpt), partial-answer "missing evidence", and clarification buttons that follow up with the chosen name. With V2 off (or the mock), the panel falls back to the legacy answer — the original demo is unchanged.

## Comparison evidence (frozen corpus, fixture correctness only)

Run with `compareSplit` (dev and held-out kept separate; held-out drove no tuning):

| split | n | old supported | V2 supported | old citation integrity | V2 citation integrity | old mean lexical | V2 mean lexical | V2 abstain / clarify |
|---|---|---|---|---|---|---|---|---|
| dev | 80 | 11 (14%) | 66 (82.5%) | 80/80 | 80/80 | 0.48 | 0.86 | 8/8, 4/4 |
| held-out | 40 | 5 (12.5%) | 33 (82.5%) | 40/40 | 40/40 | 0.45 | 0.86 | 4/4, 2/2 |

Whole corpus: old 16/120 (13%) vs V2 99/120 (82.5%) supported; mean fixture latency 2.2 ms (V2) vs 11.1 ms (old) on dev — both are in-process deterministic paths.
Reference points: the master plan proposes 80% answerable success and 95% unanswerable handling — V2 meets both on the frozen fixture corpus (live-model quality separately unverified). The old pipeline never clarifies (known miss recorded in the scorer).

## Verification (all run, not just code-read)

- `apps/server/src/ask/v2/pipeline.test.ts` (6): resolution, status citations, CEO/notes abstention, stored-reference follow-up.
- `apps/server/src/eval/v2run.test.ts` (3): corpus goldens (multi-project status, clarification, abstain set).
- `apps/server/src/http/askV2.test.ts` (real Postgres, sandbox): V2 disabled → 503; Arjun sees Maya's approval immediately (15 Nov → 22 Nov, no reload/index lag); history + provenance; bare-name clarification. **4/4 pass.**
- Browser: `e2e/ask-v2.spec.ts` (two contexts, Chromium sandbox): Maya processes the scripted meeting and approves; Arjun's V2 panel answers status/history/provenance and abstains on CEO. **1/1 pass (1.4 m).** Registered in `scripts/e2e.mjs` fresh-state list; `playwright.config.ts` boots the e2e server with `V2_ENABLED=1`.
- Original demo preserved: `e2e/demo.spec.ts` **1/1 pass (5.1 m)** with the V2 panel path live.
- Full server suite in the sandbox: **65 files, 394 passed, 12 skipped** (was 380: +14). Typecheck + lint pass (server and web). Web api/ui suites: 53 passed.

## Limitations (honest)

- Fixture mode only: `MetaLlm.plan/answerV2` exist and are validated with retry-once, but no live-model quality was measured (no spend/access authorised).
- No embeddings: retrieval is structured SQL + Postgres FTS (in-memory lexical stand-in offline). Fake vectors were not used or claimed.
- History truth is bounded: `history_snapshots` initial capture and coverage are not complete (no initial snapshot service); intervals outside recorded audit history say what they miss rather than inventing it. Deleted sources are permanently fenced (no un-delete flow).
- Follow-up context is process-local (restart loses it by design).
- The demo/e2e server (in-memory repo) has no `history_snapshots` rows by default; approval-generated audit rows are what history answers use.

## Files changed

`apps/server/src/ask/v2/{resolve,ground,context,pipeline,pipeline.test}.ts`, `apps/server/src/{llm/types,llm/meta}.ts`, `apps/server/src/http/{routes,askV2.test}.ts`, `apps/server/src/eval/{repo,v2run,v2run.test}.ts`, `apps/web/src/{api/v2,ui/AskPanel,ui/AskPanel.test}.ts(x)`, `e2e/ask-v2.spec.ts`, `scripts/e2e.mjs`, `playwright.config.ts`, this report, `docs/v2/START_HERE.md`. No shared-contract changes.

## Verify yourself

```
pnpm --filter @office/server exec vitest run src/ask/v2 src/eval/v2run.test.ts src/http/askV2.test.ts --maxWorkers=2
pnpm --filter @office/server typecheck && pnpm --filter @office/server lint
pnpm test:e2e -- ask-v2.spec.ts   # (needs Docker cloud-style stack or local e2e)
pnpm test:e2e -- demo.spec.ts
```

## Next

One integrated review of this slice. Remaining: live-model verification (separate approval), embedding decision, full Phase 2 claim-support/holdout release evidence, historical snapshot coverage. No Phase 3.
