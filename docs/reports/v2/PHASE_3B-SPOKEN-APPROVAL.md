# V2-3B.1 — spoken approval downstream proof (PHASE_3B_SPOKEN_APPROVAL)

Work package / gate: V2-3B.1 downstream slice (`docs/v2/PHASE_3B_SPOKEN_APPROVAL.md`),
parent V2-3B. Prerequisite commit: `760b423` (branch `codex/v2-0a-baseline`).
Coder model: Ember only. Stopping for lead review; **no Phase 3B.2, no Phase 5,
no merge, no hosted LiveKit**.

Status: **partial** — the downstream product proof passes end to end
(19/19 core checks in the final run) with extraction explicitly
**simulated**. Live extraction was not attempted: the $20 allowance could
not be verified and no key may be transferred into the sandbox (below).

## Budget reconciliation (done before any dispatch; provider calls this task: 0)

| Source | Figure |
| --- | --- |
| `meta-live-ledger.json` (on disk) | 145 attempts, USD 14.50 reserved, authorised USD 20 |
| `meta-retrieval-ledger.json` | cumulative USD 15.70, headroom USD 4.30 |
| `multi-project-blockers-ledger.json` | 28 attempts in file, USD 2.80 reserved, cumulative USD 18.50, headroom USD 1.50; reconciliation note: "At least 28; not a billing total. Further paid runs disabled pending reconciliation." |
| Corrected floor (`START_HERE.md` spending correction, `PHASE_2-5b6533f-review.md`) | at least USD 18.50/20 cumulative reservations; actual billing unknown; on-disk USD 14.50 ledger does not reflect the restoration |
| Later Ember attempts (`phase3-live-results.json` + reports) | Phase 3 live run: 13 transport attempts, 28,368 input / 7,424 output tokens (incl. 5,283 reasoning); panel/smoke/retrieval slices likewise token-counted only (owner free-week instruction) — **no USD prices recorded, so unspent USD cannot be inferred** |

Decision: remaining allowance is **unverified** (USD 18.50 floor vs the
USD 14.50 on-disk ledger, actual billing unknown, later Ember usage
unpriced in USD), and no secure transport exists in the isolated deployment
(empty `LLM_API_KEY` by design; transferring a key or exposing a proxy is
forbidden). Per the brief, live extraction was therefore not attempted and
the downstream proof uses a labelled injected extraction. No prompts,
keys or tokens were logged or transferred.

## Done — final run (`docs/benchmarks/v2/phase3b-approval/result.json`, classification `downstream-pass-simulated-extraction`, exit 0)

Stages are kept separate in the result JSON (`stages`):

- **SIMULATED captions (not speech):** the DEV recognizer double
  (`__callsDebug.emitCaption`) emitted each speaker's captured wording from
  their own page: Maya *"I suggest we move the Acme go-live to December 5,
  2026."*, Arjun *"Confirmed. The Acme go-live moves to December 12, 2026."*
  Disclosed adaptation: numeric day + explicit year (original clips said
  "December fifth/twelfth"); product date grounding only recognises
  numeric dates. Real Chrome speech is proven separately in
  `phase3b-second-speaker/integrated-resume-verify.json` and was not rerun.
- **REAL admission + live-key save:** zero token requests before the join
  choice on both pages; real `POST /calls/token` (throwaway loopback
  LiveKit config, MockRoom media, never connected to hosted LiveKit)
  issued `live:` keys to both; both finals accepted (1 sent/accepted per
  speaker) and received by the peer (2 finals by speaker on each page);
  Maya's End saved **exactly one meeting** (`project_room`, 2 lines,
  Maya 1 / Arjun 1, both date flags in the saved lines).
- **SIMULATED extraction:** `approval-server.mts` injects one labelled
  canned `ExtractionResult` (suggestion 2026-12-05/Maya, decision
  2026-12-12/Arjun) into the real `LlmClient` seam of an otherwise real
  server. One call, grounded first try by the real pipeline (verbatim
  quotes re-anchored, dates stated, action supported, both milestone
  proposals conflict-flagged). Ask delegates unchanged to the product
  fixture. **No provider was contacted.**
- **REAL drawer decisions (UI only):** both cards initially blocked
  ("conflicts with another proposal", Approve disabled). Cards were
  selected from rendered DOM (kind badge + title + before/after row +
  evidence quote/speaker) — never by searching a serialized response.
  Maya rejected the suggestion via its card's Reject button (record stayed
  2026-11-15), the confirmed card became approvable, and Maya approved it
  via its card's Approve button. Receipt history shows both lines
  ("Go-live 15 Nov → 12 Dec · … · approved by Maya"; "…5 Dec…rejected by
  Maya"). Verification-only API read afterwards: suggestion `rejected`,
  confirmed `approved`, exactly two proposals.
- **REAL record + second-user Ask:** milestone 2026-11-15 before End,
  after End, and after Reject (**no premature change**); 2026-12-12 after
  approval. The original commitment ("Go-live by 15 Nov", due 2026-11-15
  via `/me/day`) is unchanged — approval applied to the milestone only.
  Arjun (never-reloaded page) asked *"What's the status of the Acme
  integration?"* before the decisions → *"Go-live is 2026-11-15"* with a
  citation chip; after approval → *"Go-live is 2026-12-12"* with citation
  chip (screenshot `ask-after-arjun.png`). Network record confirms both
  `/ask/v2` answers. Note: expanding the citation chip timed out in the
  final run (recorded; the chip and claim are present).

## Attempts (all preserved: `attempt-1..4.json` alongside final `result.json`)

1. 14/19 — Ask button covered by overlapping panels at 640×360 (no result
   rendered), receipt history read on the wrong drawer tab, commitment
   read from the wrong endpoint. Drawer reject/approve and record change
   already worked.
2. Harness-error — Playwright Ask click timeout killed the run before the
   drawer stage (Ask submit made non-fatal, DOM fallback added).
3. 17/19 — receipt assertion searched ISO in a "12 Dec" receipt; panel
   read timed out on a slow response.
4. 18/19 — network proved the fresh 2026-12-12 answer arrived at the poll
   boundary while the panel DOM read timed out under SwiftShader load.
5. **19/19, exit 0** — Maya's finished page frozen after End (e2e
   precedent; frees the box), 300 s after-Ask window, clear-then-fill
   refill, submit-dispatch verification. Elapsed 356 s.

A throwaway API-only diagnostic in the sandbox (not retained) separately
confirmed `/ask/v2` returns 2026-12-12 after API approval with and without
prior turns, isolating the failures above to panel interaction timing.

## Evidence

- Sandbox `sbx_001m8gx71gkcpwdnhzr24mn3ezg` only, fresh `git archive
  760b423` checkout on isolated ports 3811/5811, `pnpm install
  --frozen-lockfile` from the warm store. Shared demo health (2567)
  verified before and after; demo otherwise untouched. Own processes/files
  removed afterwards (`Commonplace-approval/` tree, tarball, logs deleted;
  port 3811 free; no harness processes).
- `docs/benchmarks/v2/phase3b-approval/result.json` (final), `attempt-1..4.json`,
  `screenshots/{live-captions-maya,after-end-maya,drawer-before-decisions-maya,drawer-after-reject-maya,drawer-after-approve-maya,ask-before-arjun,ask-after-arjun}.png`.
  Secret scan clean (no JWTs, tokens, keys or Bearer values; token
  responses recorded as flags/counts only).
- Checks: `node --check` clean on both harness scripts locally and in the
  sandbox; no product/contract/dependency files changed (harness files
  only), so no unit/lint/typecheck suites were rerun per "avoid large
  suites"; verification is the sandbox execution above.

## Deviations / open blockers

- **Live extraction unverified** (blocked above, 0 provider calls).
  Smallest unblock: owner reconciles the USD 20 ledger (USD 18.50 floor vs
  USD 14.50 on-disk, actual billing) and provisions the authorised
  `muse-ember-1.1` transport in the isolated deployment's own env — never
  by transferring a local key through a test harness.
- Simulated recognizer double instead of speech: deliberate (speech proven
  in the second-speaker integrated runs; brief says do not repeat the
  speech investigation). Hosted two-person LiveKit acceptance, 3B.2
  server-issued session/shared transcript, and reconnect/simultaneous-end
  proofs remain open per `PHASE_3B_LIVE_MEETINGS.md`.
- Citation-chip expansion timed out in the final run (chip + claim text
  present and recorded); not in the 19 core checks.

Files changed: `scripts/v2-baseline/phase3b/spoken/{approval-downstream.mjs,approval-server.mts,README.md}`,
`docs/benchmarks/v2/phase3b-approval/**`, this report. Nothing outside "Owns";
no production or contract changes (`approval-server.mts` is harness-only,
never imported by product code).

How to verify (sandbox checkout at this commit + the two harness files):
`pnpm install --frozen-lockfile`, then
`node scripts/v2-baseline/phase3b/spoken/approval-downstream.mjs --out <result.json> --shots <dir>`
(expect classification `downstream-pass-simulated-extraction`); compare
`result.json` checks/cards/ask and the screenshots.

Next: lead review. Do not start 3B.2 or Phase 5.
