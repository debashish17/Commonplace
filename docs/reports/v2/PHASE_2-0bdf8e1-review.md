# Retrieval repair review — 2026-12-11

Accepted with reviewer correction for this local product slice. Saved live artifact records four Ember calls, overallPass=true, twoProject=answer and partialMissing=partial, with separately cited statements. This is synthetic in-memory evidence, not Postgres.

Independent reproduction found project-name-only retrieval counted an ordinary linked kickoff-success meeting as blocker evidence, suppressing the missing-project warning. Added one regression that failed before repair; constrained project-name-only fallback hits to explicit blocker vocabulary. General model-expanded content queries and per-project buckets remain. This is bounded lexical relevance filtering, not semantic proof or vector retrieval. All prior positive cases remain passing.

Independent focused verification: multi-project 8 + expansion 7 + pipeline 11 = 26 passed. No additional live calls for this review. Cloud Postgres replay and original broader quality/vector gates remain open. The implementation does not guarantee arbitrary paraphrase recall or negate every possible narrative; retain statement labels and scoped evidence.

Next product step: demonstrate the actual Ember-backed Ask panel in a local browser using existing supported app configuration, documenting exact user steps and remaining limitations. Do not start another speculative test repair cycle.
