# Review of 474d4d7

2026-12-05. Status: partial; answer-consolidation correctness and evaluation evidence need repair before another paid run.

The submitted four focused suites pass 33 tests (not the report's 30). A new reviewer pipeline regression proved that two projects sharing a blocker collapse to `Blocked: vendor contract unsigned`, losing project identities. Reviewer fixed this immediate bug by excluding explicit project-bearing claims from blocker merging; new regression plus existing usefulness tests pass 4/4.

Remaining consequential findings:

1. `consolidateEquivalentClaims` groups blocker claims solely by a regex-extracted reason, with no task/meeting subject relationship, authority or negation check. Meeting statement and current record are not interchangeable assertions. The date branch groups by first date and first milestone only; a transition and a current/pending/negated fact can share that key without being equivalent. Selecting the longest/most-cited text can discard requested information. Post-grounding rewriting needs semantic identity, not prose similarity.
2. Live usefulness is unproven by this experiment. The report explicitly contrasts an unseeded deterministic follow-up with a seeded live follow-up, then calls that a live benefit. The runner saves live outputs and expected data but does not produce a reproducible equally seeded baseline comparison or gold scores. The 4 held-out cases mostly exercise abstention/clarification. This is not evidence that a live model improves answer quality.
3. Requested-family filtering uses planner-expanded intents: a planner-added project_status lets an unsolicited milestone survive an owners/count question. Correctness and relevance must be assessed separately; don't describe the extra as requested by the user.

Budget verification: prior 40 ledger attempts preserved exactly, 60 cumulative attempts, $6 conservatively reserved against $20 total. No paid calls in this review. Original timeout remains unknown billed cost; reservations are not spend.

Next assignment consolidates these repairs offline using saved artifacts. No further paid evaluation until the comparison is fair and rewriting preserves distinct facts. No Phase 3 or release-gate claim.
