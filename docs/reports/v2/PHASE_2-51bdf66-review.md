# Review of 51bdf66

2026-12-05. Accepted: conservative consolidation repair. Not accepted: claims of independently validated gold, factual correctness or demonstrated live-model quality gain.

Observed checks: 27 tests pass across usefulness, usefulness-review, assertion-output and pipeline. Unsafe first-date/reason merging is removed; only identical text and evidence identities are deduplicated. This preserves the reviewer project-identity regression. No paid calls or ledger changes in this review.

Executed `usefulness-offline-compare.ts`. Both modes now seed the follow-up equally and answer `approved by Ava Rossi`. All 14 cases pass its lexical requested-text checks; these are not independent correctness scores. u-04 adds one claim; u-05 adds TWO, not one as the report says. Several same-text responses differ in citation metadata/order. No answer-quality improvement over deterministic baseline is demonstrated.

The script's advertised gold-validation loop did nothing. Reviewer removed that misleading heading/no-op loop and labelled the output diagnostic. It still does not independently validate facts, citation relationships or gold. The report's contradiction-filled original-live/replay paragraph must not be used as acceptance evidence. Full-suite claims with an admitted failing timeout are not a full green run.

Some new test names overstate their coverage: negation tests fall back before consolidation, and duplicate tests permit zero model statements. The conservative production helper itself is straightforward and the main regression is closed; another cycle on presentation heuristics is not justified. Broader release gates stay open.

Next: return to the original V2 product goal with a bounded historical Ask slice: explicit as-of state, before/after changes, and honest coverage gaps through the existing API. This is Phase 1/2 integration already authorized by AI_FOCUS_HANDOFF, not Phase 3. Keep remaining evaluation limitations recorded, do not claim them resolved.
