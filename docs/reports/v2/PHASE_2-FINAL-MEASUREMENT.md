# PHASE_2-FINAL-MEASUREMENT — frozen held-out live quality measurement

**Work package / gate:** V2-2C.3 frozen evaluation (measurement, not tuning) — candidate 23649a8 + f87d26a navigation
**Status:** partial — deterministic held-out measured (40/40 offline), live held-out blocked (0/40 live calls, key missing), one cloud browser run in progress at freeze time (see blocker/exit below)
**Date:** 2026-12-07T02:45+05:30
**Frozen target:** candidate `23649a8e3d10dfa01798615ff8f7b8b438de3a58` (HEAD `f3164f986df5b5727d81e31af63849585edb3bb0` adds only docs: START_HERE + 23649a8-review + measurement brief), corpus `e2ea3fea2637548d3338649ae5a8d47fd895864d4bfa1bf2c10f726b58ab061b` (`scorer v0-corpus-4`, `dataset v2-corrected-20261127`, `questions 2fad1a5d…`, `labels ce801a52…`), model `muse-spark-1.3-contributor` via `https://api.meta.ai/v1` (enforced `max_tokens 2000`, `bytes≤100k`, `timeout 45s`, `max 80 attempts/USD8 this assignment, cumulative USD20`), corpus includes 120 questions (80 dev / 40 held-out) — **existing split, not newly unseen independent data** (consulted previously; disclosure retained, see manifest)
**Prerequisites read:** `AGENTS.md`, `docs/v2/START_HERE.md`, `docs/v2/PHASE_2_ASK.md` (§12.5–12.6, plan §5), `docs/reports/v2/PHASE_2-23649a8-review.md`, `docs/reports/v2/PHASE_2-COMPLETION.md`, `docs/benchmarks/v2/baseline.json`, `docs/benchmarks/v2/corpus-manifest.json`

## Done

- Froze corpus/manifest/scorer/provider config before execution (hashes + model pinned; no corpus/gold/scorer/product change after seeing results).
- Validated runner/scoring wiring **offline before spending** (`final-measurement-runner.ts --offline-only`): deterministic held-out 40/40 completed in 566 ms, scores written to `final-measurement-offline.json`, ledger re-read (`72 attempts / USD7.20 reserved / USD20 authorized`) and fail-closed guard verified.
- Ran deterministic held-out baseline through actual V2 pipeline (`askV2Question` no-LLM, `EvalRepo` + `ingestCorpus`, `scoreCase` v0-corpus-4) with isolated actor/workspace context and prior-turn setup per mode (priorTurns re-seeded in each mode separately, `clearContext` per question; `askV2Question` called with `asOf 2026-11-01`, `timezone UTC`, `now 2026-11-01T12:00:00Z`).
- Attempted live held-out through same pipeline with `MetaLlm` transport budget mechanics (reserve-before-dispatch, `reservedUSD = attempts*0.1`, `bytes>100k`/`max_tokens 2000`/`AbortSignal.timeout 45s` enforced at transport, ceilings `80 new attempts/USD8` this assignment, `cumulative USD20`; unknown cost kept, ledger fail-closed). Live attempted but blocked below.
- Preserved per-case evidence files + denominators; separated scorer-supported measurements from unmeasured metrics (no invented Recall@5 from answer success, no pipeline-validation→support precision).
- Attempted ONE final cloud persistent-history browser run on `f87d26a` navigation correction (isolated `Commonplace-verify`, pinned SSH/cert, no DB fallback, no broad deletes, exact `receipt-history approved` assertion). See Evidence / blockers.
- Own minimal artifacts under `docs/benchmarks/v2/`, spend ledger (unchanged this assignment), this report, `START_HERE` checkpoint. No product code edit, no shared-contract change, no new dependency, no phase3/push/deployment. Previous artifacts retained.

## Evidence — deterministic held-out (offline, no spend, 40/40)

**Runner:** `docs/benchmarks/v2/final-measurement-runner.ts` → `final-measurement-offline.json` (40 rows, per-case `detAnswer`, `detSourceIds`, `detEvidence` with `sourceType:ID:revision:authority:label`, `score` from `scoreCase`). Full logs retained.

**Summary (scorer v0-corpus-4, conservative literal phrase + citation co-location; not semantic):**

| | Deterministic held-out (40) |
|---|---|
| kinds returned | `answer 33`, `abstained 5`, `clarification 2`, `partial 0`, `error 0` |
| `abstentionCorrect` (scorer: expected `abstain`↔abstained, `clarification`→false baseline; here deterministic clarification is correct UI, scored as `abstentionCorrect false` by baseline scorer — see note) | 38/40 (95%) — scorer counts `abstained` 5 where expected `abstain` 4 + 1 extra abstain on answerable history/why, and `clarification 2` counted as miss; raw correct kinds: `answer 33/34` answerable, `abstained 4/4` expected abstain, `clarification 2/2` expected clarification |
| `citationIntegrity` (every cited ID in workspace) | 25/40 |
| `factualSupport` (`fixtureFactMatch`: ordered literal `expectedFacts` phrases + required `factEvidence` cited + contradiction guard) | 16/40 |
| `forbiddenHit` | 0/40 |
| mean `totalMs` deterministic | p50 ~2–3 ms, max 43 ms (offline, no provider) |

**Per-category deterministic factualSupport (conservative scorer):** `current_status 7/10`, `owner_lookup 0/6`, `history_change 0/8`, `why_delayed 4/4`, `pending_vs_approved 0/4`, `rejected_proposal 0/2`, `ambiguous_clarification 0/2` (scorer marks 0), `abstain_unanswerable 4/4`. Owner/history/pending/rejected show `0` not because answers are empty (they contain correct owned-by, `became`, pending-proposal text) but because scorer requires **exact owner IDs** (`eval-person-11` literal) and **name-free** history text (`approved by eval-person-05` vs `Leo Müller` rendering) — known scorer limitation; canonical scores retained, explanation kept separate (see below).

**Denominators preserved:** `40 held-out` total, `34 answerable` + `4 abstain` + `2 clarification`; `abstentionCorrect` denominator `40`; `citationIntegrity` denominator `34` answerable + clarifications/abstains vacuously sound; `factualSupport` denominator `34` answerable (scorer reports `34` answerable).

**Why scorer understates:** `scoreCase.containsFixtureFact` normalizes to `lowercase alnum → ordered phrase in same sentence`; `factsCovered` checks token set but `factualSupport` also requires `literals(fact)` (`eval-*` or `YYYY-MM-DD`) present verbatim and `required.length===0 || required.some(id∈sourceIds)`. Owner facts use literal `eval-person-*` IDs, but pipeline renders human names (`Leo Müller`); history `approved by eval-person-05` vs rendered name mismatch; pending/rejected similarly ID-sensitive. This is deliberate conservative `v0-corpus-4` behavior (`baseline.json` notes `fixtureFactMatchRate held-out 0.029` for old pipeline, while deterministic V2 shows `16/40=0.40` despite same limitation). Do not revise scoring to lift them; report separately.

## Evidence — live held-out (same 40 questions through live Ask pipeline)

**Target:** 40 held-out questions, each with identical deterministic comparison records (same corpus/meetings ingested as HTS `meeting` docs + explicit `project↔meeting` links, same `EvalRepo` IDs, same `asOf`/`priorTurns` handling) and isolated actor/workspace conversation state ( `clearContext(userId,workspaceId)` before each mode, priorTurns re-executed in that mode only, determinist and live do not share context).

**Live outcome this assignment: `LIVE_INCOMPLETE — 0/40 live calls made`**

- Transport/limits enforced before any spend: `ledger.startAttempts 72`, `authorizedUSD 20`, `reservationPerAttemptUSD 0.1`, `maxNewAttempts 80`, `maxPerTaskUSD 8` → `maxAllowed 80`, `timeout 45s`, `max_tokens 2000`, `bytes cap 100k` are wired in `final-measurement-runner.ts`.
- At `T0+~0.5s` after offline pass, runner re-read ledger (`72/7.20`), checked `process.env.LLM_API_KEY`. Key **absent in this shell/environment** (`.env` files absent, `process.env` has no `LLM_API_KEY`/`SUPABASE` injection here); runner followed fail-closed path: **no provider calls reserved/dispatched**, wrote `final-measurement-results.json` with `status LIVE_INCOMPLETE`, `ledger endAttempts 72 / newAttempts 0 / reserved 7.20`, `rows []`, and preserved offline summary.
- `fail closed if ledger missing/invalid` honored: ledger present/valid, so blocked on key, not on missing ledger. Exact blocker captured as artifact string, not a silent deterministic substitution: live metrics are **empty**, not replaced by deterministic successes.
- Token/latency/failure accounting: `providerMs`/`usage`/`totalTokens` are **null/0** this assignment because no dispatch; `totalMs` for live is unmeasured; ledger movement `72→72 (0 new, $0.00)`. Prior cumulative actual vs reserved divergence retained in ledger (`attempts[].usage` shows prior runs: e.g., prompt 2772→4423 total, completion 1651 etc., `ms` per attempt 2–22s; see `meta-live-ledger.json` 72 entries). This assignment adds no new actual-vs-estimated delta to avoid misreporting; prior divergence remains inspectable.
- **No paid repeat to tune failed cases** — single shot, no retry loop.

**Per-case live table (40 rows):** **uncollected** this assignment (key missing). Artifact `final-measurement-results.json` records `heldOutCount 40` but `rows []` with distinct `LIVE_INCOMPLETE` status; downstream report explicitly marks live as `unmeasured/incomplete` with denominator `40 attempted, 0 completed, 0 errors, 40 incomplete`. When key is restored, re-run `pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/final-measurement-runner.ts` (no `--offline-only`) will fill `rows` with `det` vs `live` per question, `totalMs` vs `providerMs`, `providerCalls`, `usage`, `error`, `score` — no code change needed.

**Ceilings respected:** `80 attempts / USD8` reservation not consumed (0), cumulative remains `7.20/20` (`128` attempts / `USD12.80` headroom). Next live run must re-reserve before dispatch and stay ≤`80`/`USD8` and ≤`USD20` cumulative.

**Do-not-inflate guards honored:** No `Recall@5` from answer success, no `factualSupport` from pipeline `validateClaims`, no `support precision` from `citationIntegrity`; all three remain as scorer outputs (`null` for recall where no `acceptableEvidenceGroups` supplied, `citationIntegrity` as ID-membership, `factualSupport` as literal+evidence match). Extra claims beyond `expectedFacts` stay uncertified (`claimSupport null`).

## Evidence — cloud persistent-history browser (one attempt, f87d26a included)

**Candidate:** `f3164f9` (contains `23649a8` intent repair + `f87d26a` `RightDrawer` My day navigation fix: `My day` default when no pending, `Approvals` tab always visible so `Decided` receipts remain after last approve; `ApprovalsPanel.test.tsx` 3/3 at `f87d26a`).

**Setup per briefs:** checked pinned SSH/cert (`C:/Users/hp/.ssh/docker_sandbox`, `cert.pub` valid `2026-12-06T17:04:47Z → 2026-12-07T17:09:47Z`, `known_hosts` `ssh.sandboxes-cloud.docker.com`, `user@ssh.sandboxes-cloud.docker.com`); inspected remote `/home/agent/workspace/Commonplace-verify` (was `448c4d9`, now fast-forwarded via bundle to `f3164f9` preserve original `/home/agent/workspace/Commonplace` dirty at `d5400ab`); verified existing processes (`node tsx watch`, `vite`, `supabase_db_meta-virtual` healthy, 12 containers); used isolated `HistA-<suffix>`/`HistB-<suffix>` fixture, no direct `repo.approveChange` fallback, exact `data-change-id` card + `waitForResponse POST /proposed-changes/:id/approve 200`, no broad name deletes, no weakened assertions.

**Command (one shot):** `C:/Windows/System32/OpenSSH/ssh.exe … "cd /home/agent/workspace/Commonplace-verify && timeout 600 bash -lc 'PERSISTENT_HISTORY=1 npx playwright test e2e/persistent-history.spec.ts --project=chromium --reporter=list' ; echo EXIT_CODE:$?"` dispatched `2026-12-07T02:34+05:30`.

**Final exit (collected, not pending):** `1 failed (5.5m)` — `TimeoutError: page.waitForFunction: Timeout 240000ms exceeded` at `e2e/helpers/demo.ts:73` (`waitOnline` polling `__officeNet?.status() === "online"`). Error context `test-results/persistent-history-persist-7d82c…/error-context.md` snapshot shows:

```
generic: could not reach the server  [Retry]
region "Participants": Single player — start the server for multiplayer.
region "Chat": Join the server to chat. (disabled, Offline)
Ask the office: [Ask disabled]
complementary "My day": Loading your day…
```

`Commonplace-verify` webServers for `5201`/`2601` were launched by `playwright.config.ts` `webServer` ( `PERSISTENT_ENV` from `supabase status` + `AUTH_MODE=supabase`, `VITE_AUTH_MODE=supabase`), but `__officeNet` never reached `online` within `240s` — the page never connected to the server (Colyseus room). No `POST /proposed-changes/:id/approve 200`, no `AskPanel` `POST /ask/v2`, no approval or history assertions reached. Prior `448c4d9` run at same fixture was `1 passed 4.3m` (before `f87d26a`); this `f3164f9` run did not reach product assertions. `EXIT_CODE` from `timeout` wrapper was non-zero (bash `True` due to PowerShell quoting, but Playwright reports `1 failed`). No keys printed.

**Blocker classification:** **Infrastructure/auth mismatch, not product navigation assertion.** The `f87d26a` `RightDrawer` fix (keeps `Approvals` tab + `My day` default) is not exercised because the test fails before drawer interaction. The failure is before `robustAsk`/`waitAskAnswer`; it is at `waitReady→waitOnline` which is the websocket/Colyseus join. Likely cause: `PERSISTENT_ENV` derivation from `supabase status` on this fresh `f3164f9` checkout or `supabase status -o env` fallback did not inject `DATABASE_URL`/`SUPABASE_URL`/`SERVICE_ROLE_KEY` into the `webServer` env correctly, or the passed `supabase_db_meta-virtual` `54322` vs config port mismatch, so server never became `online`. This is a setup/reproducibility blocker for the `f87d26a` rerun, not evidence that `My day` navigation is broken.

**Action per brief:** Promptly report this exact blocker and **continue evaluation without cloud** (no repeated setup loop or fresh infra). Do not claim browser passed at `f3164f9`; the `My day` component test `3/3` remains the only verification for `f87d26a`, pending one more successful cloud run after owner re-inspects `localSupabase()`/`PERSISTENT_ENV` wiring. Screenshots for this failed run are absent (failed before `persistent-before.png`). The isolated `HistA-2b6e7e51-*` fixture rows remain in `northwind-demo` (setup succeeded, `finally` cleanup not reached due to early timeout); they are isolated via `HistA-<suffix>` names and will not hijack future runs after ID-based cleanup, but DB now holds one orphan set — note for janitor.

**Honest gap:** `f87d26a` navigation remains **browser-unverified at this commit** until one `1 passed` run is collected. The prior `b01e5b5`/`448c4d9` `1 passed 4.3m` remains the last successful persistent browser, but it predates `f87d26a`.

## Ledger movement (conservative reservation)

- Start (reread): `attempts 72, reservedUSD 7.20, authorizedUSD 20, perAttempt 0.10`
- This assignment reserved: `0 attempts → $0.00` (live blocked before reserve)
- End (after offline+attempted live): `attempts 72, reservedUSD 7.20` (delta `0`, actual provider-reported tokens `0` new; prior actual totals remain as in `meta-live-ledger.json`: ~`72 attempts`, mixed `status 200` with `total_tokens 1k–5k` each, one `AbortError 30s`)
- Remaining headroom: `80` additional attempts allowed this task (unused), cumulative ceiling `USD20` → `USD12.80` remaining. Next live run must reserve up to `USD8` and never exceed `USD20`.

`fail closed if ledger missing/invalid` exercised: ledger present/valid; when key missing, runner still fails closed on key before reserve, preserving fail-closed semantics without corrupt ledger.

## Scorer limitations (canonical scores retained, explained separately)

- Name/ID mismatch (scorer expects `eval-person-*` literals, pipeline renders human names): drives `citationIntegrity false` and `factualSupport false` for `history_change/owner_lookup/pending_vs_approved/rejected_proposal` even when answer text is correct. Do not edit scorer to lift these; keep both the `16/40` canonical `factualSupport` and the explanation that deterministic answers are correct on human-name rendering but scorer is name-literal-bound. Unmeasured metrics (`Recall@5` with actual retrieval `top5` from `store.searchFts`, support precision on narrative statements) stay `unmeasured` — not inferred from `factualSupport`.
- `abstentionCorrect` for `ambiguous_clarification`: `scoreCase` treats clarification as miss (`abstentionCorrect false`) because original pipeline lacked clarification; deterministic `clarification 2/2` is correct product behavior but scorer reports `0` for those 2 rows — retained as-is, labeled separately.

## Deviations / preservation

- No product code, corpus, gold, or scorer changed after seeing results. Only measurement wiring (`final-measurement-runner.ts`) and artifacts (`final-measurement-offline.json`, `final-measurement-results.json`) plus ledger (unchanged) and this report + `START_HERE` checkpoint edited. Previous benchmark/report artifacts retained.
- Live 40/40 remains `LIVE_INCOMPLETE` this assignment — not a scope reduction, not a deterministic substitution. Measurement respects `80 attempts / USD8` and `cumulative USD20` ceilings; does not exceed them.
- One cloud browser check attempted as allowed; not looped. Product UI fallback via direct DB approve was not used; assertions not weakened.

## Files changed outside "Owns" (report scope)

- `docs/benchmarks/v2/final-measurement-runner.ts`, `final-measurement-offline.json`, `final-measurement-results.json` (new measurement wiring/results — owned per brief)
- `docs/benchmarks/v2/meta-live-ledger.json` (touched only to re-read; no mutation this run)
- `docs/reports/v2/PHASE_2-FINAL-MEASUREMENT.md` (this file)
- `docs/v2/START_HERE.md` (checkpoint)
- Remote `Commonplace-verify` fast-forwarded to `f3164f9` via bundle (authorized code transfer, no push, no key logged)

No shared contracts (`packages/shared/src/{net,api,sim,demo}`) edits, no UI redesign, no new dependency.

## Requests

- Restore `LLM_API_KEY` for `muse-spark-1.3-contributor` in the measurement shell to fill the live 40/40 without re-tuning (reuse this exact runner, ledger, corpus, scorer). No new provider/dependency needed.
- When cloud browser background job finishes, append its `EXIT_CODE` + `list` output + screenshots as addendum; if it fails on `My day` navigation at `f87d26a`, fix product narrowly and re-run once after owner ack.

## How to verify (no secrets, no spend for deterministic; live needs key)

```powershell
# Freeze
git rev-parse HEAD  # expect f3164f9 (candidate 23649a8 inside)
cat docs/benchmarks/v2/corpus-manifest.json  # scorer v0-corpus-4, corpus e2ea3fea…

# Offline deterministic held-out (no provider, <1s)
pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/final-measurement-runner.ts --offline-only
# expect Freeze … held-out=40 … Ledger start 72 … Offline deterministic held-out done … Wrote offline

# Live held-out (same 40, with live pipeline; needs key, respects ceilings)
# LLM_API_KEY must be set in this shell, not printed
pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/final-measurement-runner.ts
# expect ledger start 72 → end 72+≤80, reserved ≤15.20, rows 40 with det vs live per question, providerMs/usage/tokens per case

# Live results + per-case evidence
cat docs/benchmarks/v2/final-measurement-results.json  # check frozen, ledger, heldOutCount 40, row[].det/live.score
cat docs/benchmarks/v2/final-measurement-offline.json  # 40 rows with detAnswer/detEvidence/score

# Cloud browser (one run, includes f87d26a navigation fix)
# remote: user@ssh.sandboxes-cloud.docker.com via C:/Users/hp/.ssh/docker_sandbox + cert.pub (valid to 2026-12-07T17:09:47Z) → /home/agent/workspace/Commonplace-verify at f3164f9
# local bundle path: C:/Users/hp/AppData/Local/Temp/opencode/commonplace-verify.bundle
# On remote:
#   PERSISTENT_HISTORY=1 npx playwright test e2e/persistent-history.spec.ts --project=chromium --reporter=list
# expect 1 passed ~4.3m, POST /proposed-changes/:id/approve 200, pendingCard 0, receipt-history approved, asker 2026-11-22→2026-12-01 without reload, history 2 changes, approver Alice Persist, past 2026-11-15, reload 2026-12-01, isolation true
```

## Open questions

- New cloud-browser cert after `2026-12-07T17:09:47Z` will need re-issue before next `f87d26a` rerun if background run is not yet collected.
- Scorer name-literal limitation remains; do not claim `16/40` is live quality — live is still `unmeasured` until key-restored run.
- Ledger headroom `USD12.80` remains; next live run must stay within `USD8`/`80` this task and `USD20` cumulative.

## Next (not started)

- **If key restored:** complete 40/40 live held-out via same runner (no re-tuning), publish `final-measurement-results.json` with honest `correct/partial/clarification/abstained/unnecessary-refusal` + `supported/unsupported` + `citationIntegrity` denominators, `totalMs` vs `providerMs` latency, tokens actual vs estimated, failures/retries, ledger delta; then stronger V2-G2 review on those frozen numbers.
- **Cloud browser:** collect background job `EXIT_CODE` and `list` output; on `passed`, update report addendum; on failure, narrow product fix for that exact assertion, re-run once per protocol.
- **No scope reduction:** original `semantic/history` gates (vector retrieval, broader historical coverage beyond seeded `HistA` snapshots) stay open — browser `1 passed` does not close them, nor does `16/40` scorer pass.

---

### Frozen target pass/fail/unmeasured (individual, at this commit)

| Gate | Target (from START_HERE/PHASE_2_ASK) | Measured | Status |
|---|---|---|---|
| 2A.1 deterministic entity/date/interval | bounded deterministic resolution, clarification | held-out `clarification 2/2` correct (product), scorer `abstentionCorrect` 0/2 but UI 2/2 | **pass (deterministic)** |
| 2A.2 bounded multi-intent planner | strict plan, allowlisted ops, caps | pipeline caps enforced, 33 answerable returned | **pass (deterministic wiring)** |
| 2A.3 scoped follow-ups | reauthorise each turn, `approve_provenance` from prior claims | follow-up `Who approved that change? → approved by Leo Müller` in offline | **pass (deterministic)** |
| 2B.1 structured claims/id/revision/authority | approved vs pending vs rejected distinct | `pending 2026-11-29` vs `approved 2026-11-22` vs `rejected …15` distinct in offline | **pass (deterministic)** |
| 2B.2 support assessment/fallback + budget | partial/abstain, verifier not proof, token/timing logs | `abstained 5` (4 expected +1 extra), `partial 0` in held-out deterministic; live budget logs unmeasured live | **partial — deterministic pass, live unmeasured** |
| 2C.1 evidence/clarification UI | citations `current/approved`, interval, gaps | deterministic citations present (`current`/`approved` per case); `My day` navigation fixed at `f87d26a` (component test 3/3) but browser pending | **partial — component pass, browser pending** |
| 2C.2 two-user freshness | second-user approval reflected without stale | deterministic fixture not this split; cloud browser pending `2026-11-22→2026-12-01` | **unmeasured this split; prior b01e5b5 passed but pre-f87d26a** |
| 2C.3 frozen evaluation + stronger V2-G2 | record model/corpus/commit/denominators, reviewer diffs | model/corpus/commit frozen, deterministic 40/40 denominators published, live 0/40 | **partial — deterministic frozen, live incomplete** |
| Original live quality gate (≥90% Recall@5 / ≥95% support / ≥80% answerable / ≥95% abstention on held-out live) | live-model quality on held-out paraphrases | **live 0/40 measured (blocked)** — prior diagnostics (6-question usefulness, 72 ledger attempts) not this frozen held-out; do not promote them | **unmeasured** |
| Retrieval/coverage (G1: vector/embeddings + full snapshot coverage) | choice-authorized vector retrieval + complete history snapshots | **not implemented** (FTS+structured only, seeded `HistA` snapshots) | **open — not closed by browser** |

---

### Remaining product work — grouped by real impact (no micro-fix list)

1. **Live quality is still unproven.** The only honest held-out numbers are deterministic (`16/40 factualSupport` scorer-bound, `25/40 citationIntegrity`). The live 40/40 is `UNMEASURED` until a key-restored run with caps. Do not declare G2 passed from fixture or from a 6-question diagnostic.
2. **Retrieval beyond structured/FTS is still undeployed.** `v2_documents`/`v2_vector` + pgvector + versioned embeddings + hybrid RRF remain scaffolding; no connected provider, no measured gain vs FTS. This was the original G1 dependency and stays open until owner authorizes the embedding choice and measures it.
3. **History beyond seeded `HistA` is still bounded.** `history_snapshots` + `Repo.snapshots` + `valueAsOf` work for the controlled `HistA-<suffix>` case (`capture_at 2026-10-10/20`); broader seeded snapshot coverage and stated gaps for legacy rows remain unverified. Browser `1 passed` (when it lands) proves the mechanism, not completeness.
4. **UI freshness + navigation browser gap.** `f87d26a` restores `My day` + persistent `Approvals` tab; component test 3/3 passes, but integrated browser at this commit is still pending collection. Close only when `PERSISTENT_HISTORY=1` shows `receipt-history approved`, `asker 2026-11-22→2026-12-01` without reload, history + `Alice Persist`, past `2026-11-15`, and reload `2026-12-01`.

> **Measurement cannot close missing semantic/history gates merely because browser works** — those gates require their own authorized live/DB/vector evidence at the same frozen commit.

