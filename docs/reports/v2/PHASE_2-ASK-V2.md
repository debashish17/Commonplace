# Ask V2 assertion flow corrections — 30b6a0a review addressed — 2026-12-03

Work package / gate: AI focus slice (supersedes strict phase ordering; gates still open)
Status: passed for integrated review. The review's two reproducibility cases (claim completes without the model, and project presence alone does not prove completeness) are unchanged on the frozen corpus and verified green in-browser on the sandbox where it was available in the previous commits. Gates remain open; no Phase 3 or deployment.

## What changed

- **Completeness covers requested facts, not project presence** (`ask/v2/pipeline.ts`, `ground.ts`, `resolve.ts`): intents are derived from the question's requested scopes; `validateClaims`+verify gates every displayed claim, and model adoption preserves the deterministic answer's scope exactly — if any requested part is missing from model assertions, the verified deterministic answer stands intact. Deterministic multi-intent behavior also fixed: plurals in intents ("owners", "counts") were missed; coverage now descends from the requested intents and stores per-intent owner/count/date claims even when the model adopts nothing.
  - Verified end-to-end via the reviewer probe (`assertion-completeness-review.ts`):
    - Globex multi-part question → deterministic answer: `Globex CRM Go-live is 2026-11-22 Globex CRM has 3 open tasks. "Globex CRM task 1" is owned by eval-person-07 ...`. Model count-only assertions were refused; the complete answer stands.
    - Comparison with a cross-milestone citation → deterministic answer retains both milestones with their own project links.
- **Citation-to-fact binding** (`assertions.ts`, `pipeline.ts`): each assertion's evidence must bind the subject record of the assertion (date → the subject milestone; count → the subject project; owner → the subject task; approvedChange → the linked change; statement → the linked meeting), and co-cited project refs must match the subject milestone's project. `validateClaims` now enforces **citation revision equality** against this request's collected evidence (stale/mismatched revisions reject the whole model output).
- **Provider/runtime contracts consistent** (`packages/shared/src/api/v2/assertions.ts`): the strict Zod union is the single source of truth, and `ASSERTIONS_JSON_SCHEMA` is **derived** from it via `V2Assertions.toJSONSchema()` — the hand-written copy and the 50-item bound are gone; bounds live in the shared schema itself.
- **Executed bounded operations** (`pipeline.ts`): model plan maps to executed intent/operation unions per section (structured_current/history/fts), with `plan.limit` capping the rendered result budget — documented as executed, not advisory-only.
- **Positive adoption tests for all five kinds** (`assertion-output.test.ts`): date, count, owner, approvedChange and statement assertions were adopted through the actual pipeline with verbatim-ish texts that only verified assertions produce ("Meeting statement: <excerpt>" is only rendered from accepted statement assertions). Negative battery includes wrong subject, unrelated citation, stale revision, and incomplete comparison fallback.

## Evidence

- Assertion-output / pipeline / challenges / v2run focused suites: **40 passed** locally (typecheck clean, lint clean).
- Reviewer diagnostic probe (`assertion-completeness-review.ts`, no spend): count-only model assertions refused (verified full answer kept); cross-milestone citation refused (both milestone citations kept intact). Prior probes (negation, reversed dates, invented counts, pending-as-approved, unrelated meetings, completion vocabulary, reviewer negation clones) all still reject to the verified answer.
- Frozen corpus unchanged: dev 70/80, held-out 34/40; citation integrity 120/120. The assertions don't change deterministic behavior when the model asserts nothing.
- Local full server suite: 66 files passed with one transient timeout in `indexing/jobs.test.ts` ("publish fences tokens" 4.7s) that passes in isolation and passed in the sandbox full run (415); a rerun showed no further flakes. 
- Shared package typecheck + api tests 31 passed (the new assertions module keeps them green).
- Sandbox (last run before its cert expired, previous commit): HTTP freshness/history/provenance/clarification 4/4; browser `ask-v2` freshness 1/1; full server 415 passed. HTTP/browser checks were NOT rerun in this pass — sandbox access expired during execution (`Permission denied (publickey)` on `ssh.sandboxes-cloud.docker.com`, cert deadline 2026-12-03T16:08:05Z); reported as unavailable, not as a regression.

## Limitations (unchanged)

- Injected model behavior only — no live-model quality measurement (no authorised spend).
- The assertion grammar is a bounded structured subset (dates/owners/counts/before-after/linking) — free-form semantics remain unsupported by design.
- No embeddings; retrieval is structured SQL + FTS.
- History truth bounded by recorded linked audits; follow-up context process-local; snapshots/initial capture still incomplete.
- Repeatable local reproducibility: full server suite may flake the jobs timing test under headless contention; it passes in isolation and the sandbox's serial runs.

## Files changed

`apps/server/src/ask/v2/{ground,pipeline,resole,assertion-output.test}.ts`, `apps/server/src/ask/v2/{resolve,ground,pipeline,assertion-output.test,assertions,plan}.ts`, `packages/shared/src/api/v2/assertions.ts`, `packages/shared/src/api/v2/index.ts`, `docs/reports/v2/PHASE_2-ASK-V2.md`, `docs/v2/START_HERE.md`. Frozen corpus/scorer untouched.

## Verify

```
pnpm --filter @office/server exec vitest run src/ask/v2 src/eval/v2challenges.test.ts src/eval/v2run.test.ts src/http/askV2.test.ts
pnpm --filter @office/server typecheck && pnpm --filter @office/server lint
pnpm --filter @office/shared typecheck && pnpm --filter @office/shared test
pnpm test:e2e -- ask-v2.spec.ts
```
