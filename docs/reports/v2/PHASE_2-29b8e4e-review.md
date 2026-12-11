# Ember server review — 2026-12-11

Status: partial. Actual factory/server wiring supports Ember Responses and preserves existing Fixture/Chat compatibility. Review found and fixed the timeout being cleared at response headers rather than after body consumption. Streamed output without terminal completion is now rejected, including incomplete streams. Responses defaults to a bounded 4000 output tokens; local git-ignored reasoning effort changed from max to low following observed incomplete output. No keys changed or logged.

Independent checks: initial adapter/factory/meta run 24 passed. After fixes, Responses suite 13 passed including stalled-body timeout and missing-terminal cases; scoped lint clean. Server typecheck run separately. No full suite rerun needed for this focused repair.

Independent live review: five Ember-only attempts, all HTTP 200 and payload completed, 5,406 input / 5,996 output tokens (5,487 reasoning). Owner's free-week instruction applies; no Spark calls or ledger edits. Dispatch journal is append-only ember-review-attempts.jsonl. Original delegate artifact retained; review artifact is ember-server-review-result.json. Extraction validates against ExtractionResult; missing-project partial answer passes. Two-project answer fails: Acme task preserved but Globex meeting blocker not retrieved/rendered, so overallPass=false. This is an actual answer-usefulness failure, not a reason to weaken the assertions. Local synthetic in-memory harness only; corrected Postgres replay remains unverified due to existing SSH failure.

The preceding delegate exceeded its own 8-call delivery allowance (reported minimum 9, possible 11). This review is separately recorded with five dispatches; no historical totals erased. Future runners must record before dispatch and preserve all run artifacts.

Next: address the observed multi-project retrieval miss using existing scoped FTS and bounded model queries; preserve extraction/transport improvements. No G2 closure or Phase 3.
