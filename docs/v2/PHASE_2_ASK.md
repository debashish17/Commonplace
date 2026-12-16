# Phase 2 — first release: trustworthy Ask

Start after V2-G1 and phase approval. Read START_HERE.md, approved 1A contracts,
G1 reports and ARCHITECTURE.md 12.5–12.6. Master plan section 2 is the release
story; section 5 contains frozen evaluation definitions.

## V2-2A — planning and context

Owns `apps/server/src/ask/v2/` planner/resolver/context files, assigned LlmClient
adapters and retrieval tools. Any new relationship schema/approval type requires
an explicit lead assignment before editing.

### 2A.1 — deterministic entity/date resolution

Test aliases, similar names, visible versus hidden entities and relative dates.
Inject clock/timezone, show explicit intervals, clarify material ambiguity.
Pass: hidden candidates never appear; previous calendar week differs correctly
from rolling seven days; simple queries keep deterministic fast paths.

### 2A.2 — bounded multi-intent planner

Needs 2A.1. Implement approved plan schema and allowlisted read-only operations.
Validate before execution; cap calls/time/results and retry once on invalid output.
Use approved relationships only, with depth/cycle limits. Pass: malicious source
text cannot issue SQL/writes, override workspace, or trigger unbounded traversal.

### 2A.3 — scoped follow-ups

Needs 2A.2. Keep bounded actor/workspace context with TTL and resolved references.
Reauthorise/retrieve every turn; generated prior prose is not factual evidence.
Pass: sign-out, expiry, revocation and restart clear or invalidate context;
ambiguous follow-ups ask for clarification. Package checks before V2-2B.

## V2-2B — claims and grounding

Owns V2 answer/validation modules, related adapters/fixtures and safe metrics.
Lead owns route/dependency integration.

### 2B.1 — structured claims and deterministic checks

Needs V2-2A. Generate claims with evidence references under the approved schema.
Check ID/revision/access/offsets and numeric/date/authority consistency. Pass:
pending/rejected statements cannot become approved values; unrelated valid IDs,
deleted chunks and wrong numeric claims fail the corresponding tests.

### 2B.2 — support assessment and fallback

Needs 2B.1. Handle narrative support with explicit limits; a verifier model is not
proof. Implement partial answers, missing-evidence explanations and abstention.
Recheck changed revisions before return with bounded retry. Record timing/token
counts/outcomes, never prompts/record text. Pass: independent gold cases detect
unsupported claims and excessive refusal; total request budget includes retries.

## V2-2C — UI and first-release review

Owns `AskPanel.tsx`, new `ui/ask/**`, assigned styling/API implementations and
contract tests, new `e2e/ask-v2.spec.ts`. Lead approves e2e fresh-state registration.

### 2C.1 — evidence and clarification UI

Needs V2-2B. Render claims, dates, approval state, missing evidence and clarification
choices in the existing panel. Authorise evidence opens. Keep mock/HTTP parity.
Pass: interaction/component tests, offline behaviour and screenshots at review
and existing test viewports. Preserve the scene and original demo API.

### 2C.2 — two-user freshness and release story

Needs 2C.1. Test second-user approval, rejected proposals, stale answers and
source revocation via existing record notifications. Keep `e2e/demo.spec.ts`
unchanged; add independent multi-project cases. Pass: both original demo and new
story work; context/index lag cannot present old data as current approved state.

### 2C.3 — frozen evaluation and stronger V2-G2 review

Needs 2C.2. Run development checks before held-out evaluation. Record exact
model/corpus/index/commit versions and all denominators. Stronger reviewer checks
actual diffs, permissions, approval races, source support and coverage. Pass:
all frozen targets and release acceptance met with reproducible evidence.
Missing live-model checks remain unverified. Stop; first release is a local
candidate, not permission to deploy or start Phase 3.
