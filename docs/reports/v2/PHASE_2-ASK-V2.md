# Ask V2 product correction — fed0ec7 review addressed — 2026-12-02

Work package / gate: AI focus slice, correction of `docs/reports/v2/PHASE_2-product-review.md`
Status: passed for integrated review — all six probe findings fixed and demonstrated through the actual flow. Gates remain open; no Phase 3.

## What changed

- **Bounded multi-entity plan (`ask/v2/pipeline.ts`, `resolve.ts`)**: resolution now returns sets. Two explicitly named projects answer together (comparison), counts read the open-task sets, wording like "Who owns it?" follows up through scoped stored entity references (stored ids only, re-read each turn). Bare shared names still clarify with visible candidates only.
- **Grounding that matches the display (`ground.ts`)**: `validateClaims` now checks ID membership AND literal support (dates, amounts, quoted strings, content words must appear in the cited records' values). The model answer text is adopted only when EVERY sentence passes the same check against the claims it ships with; substantive evidence (milestone values, owners, reasons, before/after) is what gets sent in. The injected "$1 million / complete" narrative is rejected and the grounded answer stands.
- **Correct temporals + relevant history**: "last month" = whole previous calendar month (ends on the 30th/31st, never the reference day); history claims are built from LINKED APPROVED AUDIT ROWS (actual before/after, real revisions, approver), proposal text is never presented as history; unrecorded history answers with an explicit unknown note. Coverage derives from linked audits only. "why" explanations use structured blocked reasons; workspace statement search is dropped from the why path and project linkage is enforced for FTS use.
- Preserved: the frozen corpus and scorer are untouched; existing tests are unchanged in what they assert.

## Evidence

Reviewer's repro (`docs/benchmarks/v2/ask-product-review.ts`, no network/model spend) now yields:

| Probe | Before | After |
|---|---|---|
| Which projects are blocked? | abstained | `Acme Payments Integration — Blocked: payment gateway API delayed` (project + task cited) |
| Compare Acme Payments Integration and Acme Billing Portal status | clarify (wrong) | per-project Go-live status, both cited |
| How many open tasks does Acme Payments Integration have? | go-live date, no count | `Acme Payments Integration has 3 open tasks.` (project + 3 tasks cited) |
| Status, then Who owns it? | follow-up abstained | per-task owner claims from the stored project reference |
| Invented model narrative | displayed | rejected; grounded claims kept (`Go-live is 2026-11-22` only) |
| Last month @ 2026-12-02 | end 2026-12-02 | **2026-11-01 → 2026-11-30** |

Frozen corpus (unchanged scorer; dev/held-out separate):

| split | n | old supported | V2 supported | V2 abstain | V2 clarify | citation integrity |
|---|---|---|---|---|---|---|
| dev | 80 | 11 (14%) | 70 (87.5%) | 10 | 4 | 80/80 |
| held-out | 40 | 5 (12.5%) | 34 (85%) | 5 | 2 | 40/40 |

- Warehouse checks (real Postgres, sandbox): HTTP two-user freshness, history + provenance, clarification — 4/4; indexing/memory suites included in the 85-test targeted run.
- Browser (Chromium sandbox): `e2e/ask-v2.spec.ts` 1/1 (1.3 m); original `e2e/demo.spec.ts` 1/1 (4.3 m) with the V2 panel path live.
- Suites: server 65 files, **398 passed**, 12 skipped. Typecheck + lint clean (server; web unchanged since last run).

## Limitations (unchanged)

No live-model measurement (gating path are exercised only by the injected fake); no embeddings; history truth bounded by recorded linked audits (unrecorded periods disclose the gap); follow-up context is process-local; snapshots/initial capture still incomplete.

## Files changed

`apps/server/src/ask/v2/{resolve,ground,pipeline}.ts`, `apps/server/src/ask/v2/pipeline.test.ts` (probe-case regressions), this report, `docs/v2/START_HERE.md`. No shared-contract or evaluator changes.

## Verify

```
pnpm --filter @office/server exec vitest run src/ask/v2 src/eval/v2run.test.ts src/http/askV2.test.ts --maxWorkers=2
pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/ask-product-review.ts
pnpm test:e2e -- ask-v2.spec.ts
pnpm test:e2e -- demo.spec.ts
```
