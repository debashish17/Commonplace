# Phase 3 — reliable meeting extraction

Needs V2-G2 review and phase approval. Read START_HERE.md, approved extraction/
proposal contracts, ARCHITECTURE.md sections 7 and 12.5, and master Phase 3.
Parent package V2-3A extends existing transcript ingestion; it does not add audio.

Owns `apps/server/src/meetings/**`, assigned extraction adapters,
`apps/web/src/ui/ApprovalsPanel.tsx`, adjacent evidence components/tests and new
meeting e2e tests. Lead approves shared schemas, migrations, routes/index hooks.

### 3A.1 — labelled extraction cases and evidence spans

Build synthetic held-out transcript cases for suggestions, decisions, commitments,
uncertain owners/dates, conflicting speakers and duplicate actions. Implement
field-aware scoring and exact source-offset validation tests. Propose contract
extensions to the lead; implement only once approved.
Pass: labels/scoring distinguish action type, entity, owner, date and evidence;
invented timestamps and quotations fail. Never alter original Acme expected output.

### 3A.2 — extraction and proposal conflict handling

Needs 3A.1. Extend the existing LlmClient pipeline and entity mapping. Ambiguity
requests clarification; duplicate/replayed input does not multiply actionable
changes. Reuse stale-approval guards. Invalid responses retry once then fall back.
Pass: suggestions do not silently become decisions; unknown owners/dates stay
unknown; every new proposal has actual supporting text; no autonomous writes.

### 3A.3 — review UI, indexing and V2-G3

Needs 3A.2. Display evidence and unresolved fields in approval UI. Test approved
changes and transcripts enter their correct evidence classes through existing
index lifecycle; rejection leaves current records unchanged. Run extraction F1
and invented-field rates on unseen cases, original demo regression and package
checks. Pass: agreed targets with evidence, no unsupported extraction claims.
Stop at V2-G3. STT/live-call capture needs a separate owner-approved package.
