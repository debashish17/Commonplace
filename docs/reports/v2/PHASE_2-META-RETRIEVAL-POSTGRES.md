# Meta retrieval: real Postgres acceptance, 2026-12-07

Work package / gate: Phase 2 expanded retrieval integration review
Status: passed for this bounded integration slice; overall G2 remains open.

Done: Refreshed pinned SSH access. Replayed the previously saved live Meta plan (dev-meta-02) through the actual Postgres memory store and Ask pipeline. For "What is preventing Acme Payments Integration from progressing?", both the original blocked query and the full question returned zero FTS hits. Expansion disabled returned abstained; enabled returned the exact linked meeting statement about the payment provider API. Assertions checked source ID, revision 2, statement authority, verbatim excerpt and offsets. Created isolated temporary records and deleted only their workspace afterward; process exited 0.

Evidence: `docs/benchmarks/v2/meta-retrieval-postgres-result.json`; reproducible runner `docs/benchmarks/v2/meta-retrieval-postgres.ts`. Cloud checkout based on 4878d88 plus the runner import fix: database setup uses the existing repository service connection instead of a docs-level postgres dependency. Output: passed=true, originalHits=0, fullQuestionHits=0, without=abstained, with=answer, providerCalls=0.

Deviations: This is saved-live-plan replay with deterministic grounded rendering, not a fresh paid end-to-end model run, browser run or broader quality evaluation. No production code change or migration. No full suite rerun for this acceptance runner.

Files changed outside Owns: none; review runner, artifact and checkpoint documentation only.
Requests: none.
How to verify: With the existing local Supabase running in the cloud checkout, run `pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/meta-retrieval-postgres.ts`. The runner cleans its own random workspace. Do not point it at production.
Open questions: Broad live usefulness and original vector acceptance remain separate open gates. This one synthetic example does not establish general relevance or quality uplift.
Next: Accept this integration result without another tests-only repair cycle. Prioritize broader user-facing usefulness within the existing Meta budget. No Phase 3 or deployment started.

Spend: no new provider calls. Cumulative conservative reservations remain USD15.70 of USD20, not a statement of billed spend.
