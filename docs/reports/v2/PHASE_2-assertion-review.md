# Integrated assertion review — 2026-12-02

Work package / gate: Ask V2 AI slice, review of 1a1bd76
Status: partial; assertion direction supported, release gates remain open.

Done:
- Corrected the provider JSON schema: variant-specific subject kinds, numeric counts, change IDs, negation and required fields.
- Fixed repeated dates in assertion rendering.
- Return accepted model claims and their citations alongside their answer, instead of retaining unrelated deterministic claims.
- Added a positive-path integration regression that distinguishes accepted model output from fallback and checks its corresponding citations. The assertion supplies both project and milestone evidence for the rendered project label and date.

Evidence independently run locally:
- `pnpm --filter @office/server exec vitest run src/ask/v2/assertion-output.test.ts src/ask/v2/pipeline.test.ts src/eval/v2challenges.test.ts --maxWorkers=2`: 28 passed, three files.
- Server typecheck and lint passed.
- Builder's cloud/full-suite/browser numbers were not independently rerun for these narrow changes. No live model calls made.

Remaining material limits:
- `verifyAssertion` for approved changes checks change ID, values and authority, but does not bind the assertion subject to the change's actual target milestone. Typed shape alone does not prove that relationship.
- Citation membership currently checks IDs, not equality of supplied revisions with retrieved revisions. Subject-to-citation binding also needs a uniform rule across assertion kinds.
- Runtime parsing remains handwritten rather than the claimed strict Zod union; provider-schema correction is not a live-provider compatibility result.
- The new positive test demonstrates adoption, not answer completeness: a model can select one fact from a comparison. Evaluation must measure requested coverage as well as factual correctness.
- No live-model quality measurement; existing fixture scores do not establish it. Snapshot/history and embedding gates remain open.

Deviations: reviewer fixed small wiring defects directly under the owner's instruction.
Files changed outside Owns: none.
Requests: none; no new dependencies, paid calls or shared contracts.
How to verify: commands above; inspect assertion-output.test.ts.
Next: one integrated AI-quality pass covering subject/citation binding and positive adoption/completeness across all five assertion kinds. Evaluate actual model behavior separately when spend is authorized. No Phase 3 started.
