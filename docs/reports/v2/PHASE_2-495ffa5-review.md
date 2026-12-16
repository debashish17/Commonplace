# Review: live Ask alignment at 495ffa5

Date: 2026-12-05
Status: implementation accepted for bounded live re-evaluation; not a Phase 2 gate pass.

## Findings

No blocking correctness regression found in the inspected changes and focused checks. Planner intents now have an explicit shared enum. Citation augmentation follows request-authorized relationships; subject, revision and approval checks remain. Names render from authorized people. Valid assertions survive independently invalid additions, subject to completeness and final rendering validation.

The implementation report overstated saved-response regression coverage: its tests reconstruct examples and read analysis statistics, rather than replaying the original assertion payloads. The reviewer added `docs/benchmarks/v2/live-alignment-review.ts` to close the immediate evidence gap without paid calls or changes to saved artifacts. This is a diagnostic replay, not an automated gold-scored acceptance suite.

## Evidence actually run

- Focused Vitest: live-alignment, assertion-output, pipeline, v2challenges, v2run: 49/49 pass.
- Server and shared typecheck and lint: pass.
- Unchanged frozen evaluation: dev 56/80 supported; held-out 28/40; citation integrity 120/120. Do not report the old 70/80 and 34/40 as current raw scores.
- A separately labelled diagnostic substitution of authorized person names back to their IDs recovers exactly 14 dev and 6 held-out cases. This explains the entire score difference. Product output, frozen labels and scorer were not modified.
- Offline replay uses original `meta-live-results.json` plans/assertions, with independent baseline/replay context and a seeded history turn for the follow-up. Cases 1, 2, 3, 4, 5, 8, 10 and 12 differ from the current deterministic fallback in claims/citations. Cases 6, 7, 9 and 11 retain deterministic behavior. Case 6 says `approved by Sara Kim`.
- Old free-form plans are now rejected. Replay does not prove that newly generated plans follow the new prompt/schema. Some adoption differences are citation-level rather than improved prose.

## Remaining product work

Replayed blocker answers can repeat equivalent facts (`Meeting statement: Blocked because ...` followed by `Blocked: ...`) and add owners/dates beyond the immediate question. This is a non-blocking answer-focus issue to assess in the next live run, not a reason to restart infrastructure repair.

Next: one bounded live evaluation under the owner's existing Meta spending authorization, recording canonical plan generation, assertion adoption versus fallback, factual coverage and readability separately. No paid calls, cloud DB checks or browser runs were performed in this review. Phase 2 remains partial; Phase 3 was not started.

Reproduce offline:

```powershell
pnpm --filter @office/server exec tsx ../../docs/benchmarks/v2/live-alignment-review.ts
```
