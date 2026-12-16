# Integrated review of 200000f — 2026-12-03

Work package / gate: Ask V2 answer correctness
Status: earlier two product probes fixed; reviewer corrected remaining owner omission. Live-model/release acceptance remains open.

Done:
- Independently reran both saved probes. The plural status/owners/counts question now returns all deterministic facts, and the cross-project milestone citation falls back to correctly cited comparison claims.
- Verified provider schema derives from the runtime Zod schema and each assertion requires its supporting subject source.
- Found a remaining completeness defect: a valid date + count + one owner passes intent-family coverage and drops the other two known owners. Extended the saved probe to reproduce it. Fixed directly by retaining independently verified deterministic claims absent from accepted model output.
- Added a regression that proves model adoption through the count's narrower citation set while checking all three owners remain in the answer.
- Restored the missing 50-assertion runtime maximum; the derived provider schema now inherits it. Added boundary coverage.

Evidence:
- Before reviewer changes: assertion-output, pipeline, v2challenges suites: 32 passed.
- After reviewer changes: same suites: 34 passed, three files.
- Server/shared typecheck and targeted lint passed.
- No cloud, browser, live-model or full-suite rerun. Older browser passes are historical evidence, not verification of this commit.

Remaining evidence limitation:
- The builder's approvedChange adoption test supplies six assertions but expects five claims, with no assertion that approved-change text was rendered. It can pass on fallback and does not prove approvedChange adoption. Its comparison date test also matches fallback; the new reviewer test independently proves date/count/owner adoption as a valid set. The statement test does distinguish adoption by its rendered prefix.
- Complete live-model quality, broader history coverage and first-release gates remain unverified. Retaining known facts prevents omission; it does not establish that every arbitrary requested intent was understood.

Files changed outside Owns: none under reviewer small-fix authority.
Requests: none.
How to verify: run the three focused suites above and `pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/assertion-completeness-review.ts`.
Next: establish a genuine approved-change adoption case, then assess realistic model-backed answers under an explicitly authorized budget. No infrastructure review loop, new phase or deployment.
