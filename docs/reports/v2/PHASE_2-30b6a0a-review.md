# Ask assertion review of 30b6a0a

Work package / gate: integrated Ask V2 review, 2026-12-03
Status: partial. Runtime Zod validation and revision equality improved; the four reported limits are not all closed.

Evidence: independently ran the assertion-output, pipeline and v2challenges suites: 31 passed across three files. Ran `pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/assertion-completeness-review.ts` on the synthetic corpus. No cloud/browser/full-suite or live-model rerun.

## Product blockers

1. Completeness checks project IDs, not requested facts/intents. For `status and owners and counts for Globex CRM`, the deterministic answer gives the go-live date; an injected count-only response replaces it with `Globex CRM has 3 open tasks.` Both return `answer`. The model drops the known date, and the baseline itself does not cover the requested owners. Preserve supported requested parts and explicitly mark unavailable parts; project presence alone is insufficient.
2. Facts and citations are checked separately. In a two-project comparison, a date assertion for Acme Payments Integration is accepted citing that project's name plus Acme Billing Portal's milestone. Both milestones have the same date/name, so lexical validation passes. Require each assertion's supporting source to match its subject (or actual linked change), not just be another accessible record at a matching revision. The saved probe reproduces both defects.

## Evidence and contract gaps

- `assertion-output.test.ts` contains four cases but no statement or approvedChange assertion. The date case can pass on the deterministic answer; one expectation compares claim text to itself. Thus the report's positive adoption proof for all five kinds is unsupported. Replace tautological checks with output/citation distinctions that fail on fallback, and cover all five kinds.
- The provider JSON schema remains manually duplicated and less strict than Zod: evidence arrays have no item schema, variant objects allow unspecified properties, and runtime assertions have no matching 50-item maximum. Moving both declarations into one file does not prevent drift. Derive the schema using existing supported tooling or enforce equivalence with contract tests.
- Approved-change target binding uses proposed-change `c.targetId`; describing it as an audited target is stronger than the implementation. Review that relationship together with the required change citation.

Done: inspected implementation and test/report claims; preserved executable product reproductions. No product edits or tests weakened.
Files changed outside Owns: none (review documentation and diagnostic script).
Requests: none.
Next: finish the existing integrated assignment against these observable failures. No new phase, infrastructure work, deployment or model spend. Assess useful complete answers, not aggregate test counts.
