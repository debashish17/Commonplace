# Commonplace V2 — Implementation Plan

Date: 2026-11-26  
Status: Implementation started; V2-0A remains partial. Later phases are gated.  
Source roadmap: [Commonplace V2 — Technical Improvement Plan](../Commonplace_V2_Technical_Improvement_Plan.md).

Execution update (2026-11-27): the owner requested small assignments for a cheaper
model, followed by later review. Start with [the V2 handoff guide](v2/START_HERE.md)
and its six phase briefs. Those briefs subdivide the packages below; they preserve
their scope, acceptance criteria and gates. V2-0A has started and remains partial;
see [its checkpoint](reports/V2-0A.md). Implementation of later packages has not begun.

## 1. Agreed direction and document authority

The first V2 release will deliver trustworthy answers across multiple projects and their history. Preserve the 3D office, human approval, receipts, abstention and the deterministic Acme demo. Rendering and multiplayer changes follow measured problems.

This document translates that direction into proposed contracts, work packages and gates. It does not approve new dependencies, providers, shared-contract edits, hosted changes or implementation phases. The owner reviews this plan before Phase 0 begins. Package ownership below takes effect when the package and any necessary exceptions are approved.

- [AGENTS.md](../AGENTS.md) and [ARCHITECTURE.md](ARCHITECTURE.md) remain the current operating rules and locked architecture. Proposed extensions are consolidated by the lead in V2-1A before dependent implementation.
- [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) and [WORK_PACKAGES.md](WORK_PACKAGES.md) remain the history and acceptance reference for the existing application; V2 uses the distinct `V2-` package prefix.
- Proposed relationship to [USP_A_IMPLEMENTATION_PLAN.md](USP_A_IMPLEMENTATION_PLAN.md): retain its receipts and trust direction; prioritise this V2 intelligence work next. Guests, external capture, SSO/SCIM, CRM/MCP and other integrations remain separately gated backlog. This sequencing decision needs confirmation with this plan; those features are not silently included or cancelled.
- No new asset sources, camera changes, autonomous record writes, Python backend, graph database, Redis, microservices or autonomous agents are required by the first release.

## 2. First release: what a person can do

From the existing Ask panel, ask:

> Why is the Acme integration delayed, who owns the blocked work, and what changed since last week?

The answer must:

1. Resolve the intended project, asking for clarification when several matches are plausible.
2. Explain a recorded blocker and identify assigned owners without inferring personal blame.
3. Compare supported historical values with current approved values, showing the date range used.
4. Attach evidence to each factual claim: record or event, source meeting/excerpt when available, and approval provenance when applicable.
5. Distinguish a suggestion, pending proposal, rejected proposal and approved change.
6. Answer supported parts and explicitly identify missing evidence for the remaining parts; completely unsupported questions abstain.
7. Support a follow-up such as “Who approved that change?” using authorised context.
8. Reflect an approval made by a second user without requiring a reload. Indexing lag must not make an older value appear current.

The demonstration dataset contains several customers with similar names, unrelated meetings, repeated deadline changes and inaccessible records. A successful answer cannot depend on an Acme-specific response template.

First release includes the text/transcript and approval capabilities already present. Improving extraction from arbitrary transcripts is Phase 3; live audio capture and transcription remain separate work. Personal notes are excluded from the first search index, preserving their existing private behaviour. Adding author-only note search remains explicit later scope.

## 3. Source baseline and changes to the roadmap

Read-only inspection used local commit `d6ed27f`. The root V2 roadmap was untracked. No runtime tests, hosted checks or performance measurements were performed during planning; older handoff results are historical evidence, not fresh verification.

| Area | Existing implementation | V2 work |
|---|---|---|
| Ask classification | `apps/server/src/ask/classify.ts`: rules and token overlap; decision questions lose entity scope | Preserve fast paths; add ambiguity handling, typed planning and temporal resolution |
| Retrieval | `apps/server/src/ask/retrieve.ts`: project/account retrieval includes workspace-wide meetings | Explicit entity links, bounded structured queries, full-text and semantic retrieval |
| Citations | `apps/server/src/ask/pipeline.ts`: membership of source IDs in the retrieved set | Claim-to-evidence mapping, revision checks, support assessment and partial answers |
| Meetings | `apps/server/src/meetings/`: arbitrary transcript input, extraction, validation, mapping | Better extraction quality, excerpts, deduplication and conflicts |
| Approval/history | `apps/server/src/db/{repo,postgres}.ts`: transactional approvals and audit rows | Direct change/event links, actual before/after values, stale-proposal checks and reliable history |
| Receipts | `apps/server/src/receipts/compose.ts`: matches audit entries by values/table | Direct provenance links for new changes; explicit uncertainty for legacy matches |
| UI/API | `apps/web/src/ui/AskPanel.tsx`, mock/HTTP `OfficeApi` implementations | Evidence display, clarification and follow-ups with compatible legacy behaviour |
| Multiplayer | Shared simulation, authority, prediction, interpolation and reconnect already exist | Measure first; optimise only demonstrated bottlenecks |

Sequencing changes from the source roadmap:

- Move the minimum reliable history model into Phase 1 so Phase 2 can answer historical questions.
- Introduce permissions, index invalidation and durable indexing work with retrieval, then repeat their verification at release.
- Establish a corrected structured/full-text baseline before adding vector search; measure each addition separately.
- Release trustworthy Ask after Phase 2. Phase 3 extends meeting intelligence; it does not rebuild transcript input or approvals.

## 4. Proposed shared designs

These are reviewable decisions for V2-1A, not edits to the current contracts.

### 4.1 Evidence, relationships and historical truth

Keep existing operational tables as the current source of truth. Search documents and embeddings are derived data. Reuse existing account/project/task/owner foreign keys rather than duplicating them in a generic graph.

Every evidence item identifies its workspace, source type and ID, source revision, authority/status and source location. Transcript locations use validated character/segment offsets, with speaker and timestamps only where the original input supplies them. Do not manufacture timestamps or speakers for pasted text.

| Evidence class | What it can establish |
|---|---|
| Current operational record | Current approved values and assigned owner |
| Approved change and audit event | The actual change, its approver and when the approval was recorded |
| Transcript excerpt | What was said, including suggestions and disputed statements |
| Pending/rejected proposal | What was proposed or rejected; never the current operational state |

Add explicit meeting-to-entity associations and provenance where supported by existing record links or validated meeting context. Room location alone cannot establish that every statement concerns one project. Ambiguous associations remain unresolved; the system must not assign unrelated meetings to a project to improve recall.

Extend the existing audit path with stable change/event linkage and record revisions. Approvals lock the target record, verify the proposal's expected state, capture the actual before/after fields and write the audit event and indexing job in the same transaction. A stale proposal returns a conflict and requires a fresh review. Rejected proposals produce no operational-state transition. Both in-memory and Postgres implementations observe the same approval behaviour.

Keep meeting occurrence time, approval/recording time and any explicitly supplied effective date separate. Historical queries default to what had been approved at the requested time. Do not infer that a proposal took effect when somebody first mentioned it.

Establish a documented initial snapshot and history-coverage boundary. Backfill legacy audit links only when unambiguous; mark uncertain provenance and gaps. Historical answers outside reliable coverage must disclose the gap or abstain. Existing audit data is not automatically a complete historical ledger.

New dependency or supersession relationships require explicit supporting evidence and human approval when AI proposes them. Begin with current foreign-key relationships and approved history; add `DEPENDS_ON`, `BLOCKS` and `SUPERSEDES` only with a defined write/approval path. Bound traversal depth, result count and cycle handling.

### 4.2 Retrieval and access

Use one server-side retrieval interface over structured SQL, PostgreSQL full-text search and, later, pgvector. All branches take authenticated claims. Apply workspace and source access rules before candidates enter ranking, reranking, model context or user-visible results. Validate linked endpoints belong to the same authorised workspace.

Index source text in bounded segments that preserve useful context and exact offsets. Start with paragraph/speaker boundaries and size limits; evaluate topic segmentation before adding another model call. Key chunks by source and revision. Track embedding model/version/dimension and content hash; never mix incompatible embeddings.

Use structured queries for owners, dates, counts, current status and approved history. Use full-text and vector search for relevant text. Combine eligible results with RRF, deduplicate at evidence/source level and select within a token budget. Authoritative current values must remain available even when old transcript text ranks highly. Additional reranking is an experiment, adopted only after a measured gain.

Index stored transcripts as statements, not approved facts. Approval creates or updates authoritative evidence and must not wait for an embedding call. A Postgres job table, written transactionally with source changes, supports retries, leases, bounded attempts and idempotent processing. Initially poll it with bounded asynchronous work in the existing server; profile contention with the office tick before proposing a separate worker service.

Update and delete events invalidate old revisions. Reauthorise and validate current source versions before using retrieved content; exclude stale or inaccessible chunks even if an indexing job has not completed. Structured reads remain available during embedding outages. Rebuilds are repeatable and versioned. Test worker crashes, duplicate delivery, out-of-order completion, source deletion and membership revocation.

### 4.3 Planning, grounding and follow-ups

Deterministic fast paths remain for simple queries. Complex questions produce a strict Zod-validated plan using an allowlist of read-only operations, resolved entity IDs, explicit date intervals and bounded result limits. The model never supplies executable SQL, chooses a workspace or invokes writes.

Ambiguous names yield a clarification containing only visible candidates. Resolve dates using an explicit request/workspace timezone and an injected clock. Distinguish a previous calendar week from a rolling seven-day interval; show the chosen interval and clarify material ambiguity. Tests freeze both clock and timezone.

All generative calls remain behind `LlmClient`; add planner/grounded-answer capabilities there with fixture implementations. Embeddings have a small separately injectable provider interface. Validate every model output with shared Zod schemas, retry invalid output once with the validation error, then take a bounded fallback. Set request-wide time, tool-call and token limits so per-stage retries cannot create an unbounded workflow.

Generate structured claims with evidence references. Validate IDs, revisions, accessible excerpts, numeric/date values and authority rules deterministically wherever possible. Assess narrative support separately; a model verifier is fallible and cannot certify its own accuracy. Remove unsupported claims, state missing information or abstain. Measure both false acceptance and excessive refusal against independently labelled cases.

Proposed compatibility path: retain `POST /ask` and introduce opt-in `POST /ask/v2` with a separate shared response union for `answer`, `partial`, `clarification` and `abstained`. Keep the old strict response shape and original demo working. New evidence reads enforce the same permissions as source reads. Update mock and HTTP implementations under one contract test suite.

For follow-ups, keep bounded server-side context keyed to the authenticated user and workspace, with a short TTL. Store resolved references, not trusted factual conclusions from previous generated prose. Re-read and reauthorise source records on every turn. Clear context on sign-out, workspace change or expiry; after restart, request clarification instead of guessing. A durable conversation product is not required for the first release.

### 4.4 Telemetry and operating modes

Record request IDs, pipeline stage timings, model/index versions, result counts, token usage, retries and outcomes. Keep transcript text, question text, prompts, answers, credentials and private record contents out of ordinary logs. Evaluation artifacts use synthetic data and explicit access controls. No observability service is required initially.

Keep three results separate: deterministic fixture correctness, real Postgres retrieval correctness, and live-model quality. Fake embeddings can test interfaces but cannot demonstrate semantic retrieval quality. No-key mode keeps the original demo usable and clearly identifies unavailable V2 capabilities.

## 5. Evaluation contract

V2-0B creates a seeded synthetic corpus with at least three workspaces, five accounts, ten projects, twelve people and two hundred meeting documents. Include similar names, multiple projects discussed in one meeting, unrelated meetings in the same room, changing owners/deadlines, missing history, conflicting statements and private notes that must not enter the first index.

Start with at least 120 questions: 80 development cases and 40 held-out cases, with exact category counts published. Hold out scenarios and paraphrases rather than random near-duplicates. Keep expected answers and relevance labels out of prompts and indexes. If held-out failures drive implementation changes, version the test set and obtain a fresh holdout before making generalisation claims.

Each case specifies the actor, workspace, reference clock/timezone, question, expected entities/intents, acceptable evidence groups, expected facts, forbidden claims and expected answer/clarification/abstention. Include inaccessible evidence, prompt injection in source text, ambiguous follow-ups and stale revisions. Freeze the corpus, model configuration and scoring version when comparing variants.

Proposed release targets are reviewed and frozen at Gate V2-G0 before candidate tuning:

| Measure | Definition and initial target |
|---|---|
| Retrieval Recall@5 | At least 90% of labelled evidence groups retrieved in the top five per retrieval subtask; publish per-category results and denominators. For subtasks requiring more than five groups, report an appropriate larger k and complete-evidence coverage separately. |
| Citation integrity | 100% of displayed references resolve to authorised evidence at the stated revision in the test suite. |
| Claim support precision | At least 95% of emitted factual claims supported by their cited evidence; human-labelled checks calibrate any automated judge. |
| Answerable-question success | Initial proposal: at least 80% of answerable questions receive a correct answer covering every required intent. Publish partial-answer and refusal rates separately. |
| Unanswerable-question handling | At least 95% correctly abstained or explicitly limited, without invented facts. Clarification cases are scored separately. |
| Security and writes | Zero observed cross-workspace/private-content disclosures or unauthorised state changes in deterministic, database and adversarial tests. This is test evidence, not a universal security claim. |
| History correctness | All deterministic cases distinguish pending/rejected changes from current state, handle stale approvals and obey the history-coverage boundary. |
| Latency, cost, context | Measure p50/p95 end-to-end latency, stage timing, token use, initial indexing cost and marginal query cost; show cache state, failures and retries. Agree numeric budgets at G0 after baseline measurements. |
| Meeting extraction, Phase 3 | Target field-aware action/decision extraction F1 of at least 85%; separately score invented owners/dates, suggestions treated as decisions and evidence-span validity. |

Publish raw counts, category breakdowns and uncertainty, not only a combined percentage. A system that abstains on every question fails answerable-question success. A source ID existing is not a supported claim. Missing live-provider access means quality is unverified, not that fixture scores establish it.

Compare these variants with unchanged fixtures and, where applicable, the same generation model/configuration: original pipeline; scoped structured retrieval; structured plus full-text; hybrid retrieval; hybrid plus planning; grounded claims; optional reranking. Record corpus/commit hashes and environment. Account for model variability with repeated runs on a documented fixed subset and include the added cost.

## 6. Work packages and phase gates

Run packages sequentially unless a later explicit assignment authorises parallel work. Shared files listed in successive packages have one owner at a time. Every package owns its adjacent new tests and `docs/reports/<ID>.md`; proposed new paths below do not exist yet. Lead-owned integration edits must be assigned before implementation, not improvised by a lane.

All packages follow the existing definition of done. Tests for logic precede implementation. A gate report names passed, failed and unverified checks, deviations and next work. Stop at each gate for review before starting the next phase.

| Phase | Deliverable | Gate |
|---|---|---|
| 0 | Preserved baseline, evaluation corpus and measured starting point | V2-G0 |
| 1 | Reliable change history, scoped retrieval and recoverable indexing | V2-G1 |
| 2 | Grounded answers, clarification, follow-ups and evidence UI: first release candidate | V2-G2 |
| 3 | More reliable proposals from arbitrary meeting transcripts | V2-G3 |
| 4 | Measured multiplayer, rendering and AI performance improvements | V2-G4 |
| 5 | Production verification, approved rollout and reproducible benchmarks | V2-G5 |

### Phase 0 — Preserve and measure

**V2-0A — Baseline audit and performance samples**

- Depends on: approval to start Phase 0.
- Owns: `docs/reports/V2-0A.md`, `docs/benchmarks/v2/**`, new `scripts/v2-baseline/**`; product files are read-only.
- Work: record exact source revision and working-tree state; create a local baseline tag for the confirmed source commit without including unrelated uncommitted files. Audit test coverage, current auth/storage modes, approval conflicts and historical gaps. Run current checks and demo. Sample multiplayer/rendering performance under documented hardware and browser conditions; verify local Postgres and extension availability without changing hosted services.
- Acceptance: original demo reproducible; fresh check results and all skipped suites identified; baseline sources preserved; measurements clearly separated from unmeasured hypotheses. A missing database/GPU environment is recorded as a blocker to its measurement, not a pass.

**V2-0B — Corpus, evaluator and AI baseline**

- Depends on: V2-0A.
- Owns: new `apps/server/src/eval/**`, `docs/benchmarks/v2/**`; corpus and read-only baseline adapters stay separate from `packages/shared/src/demo`.
- Work: build the evaluation corpus and scoring described in section 5; run the existing Ask and extraction interfaces unchanged. Provide isolated test-repository adapters and a local-only corpus loader; never seed a hosted or ordinary demo workspace. Document runnable commands using existing tooling; new package scripts require a lead-owned manifest edit.
- Acceptance: deterministic scorer tests catch fabricated citations, unrelated evidence and an always-abstain system; cases reproduce from a seed; baseline report includes retrieval and, if authorised, live-model results with costs.

**Gate V2-G0:** baseline, corpus, measurement method and known failures reviewed. Freeze thresholds, provider/spend choices, first-release scope and required contract exceptions. No architecture rewrite is needed to collect the baseline.

### Phase 1 — Reliable memory and retrieval

**V2-1A — Contracts and integration slots (lead)**

- Depends on: V2-G0 and explicit approval for shared-contract/architecture changes.
- Owns: new `packages/shared/src/api/v2/**`, its exports in `packages/shared/src/api/index.ts` and `packages/shared/src/index.ts`; `apps/server/src/llm/types.ts`, fixture/adapter compatibility changes; `apps/server/src/{deps,env}.ts`; `apps/server/src/http/routes.ts`; web API types and initial mock/HTTP slots; `.env.example`; `docs/ARCHITECTURE.md`, `docs/HANDOFF.md`. Manifest/lockfile edits are limited to approved dependencies.
- Work: settle evidence revisions, event links, retrieval/LLM schemas, date semantics, V2 endpoint and response union, clarification, scoped context, limits, feature configuration and store interfaces. Finalise actual new migration names and integration ownership for the next packages.
- Acceptance: valid/invalid schemas tested; legacy API and fixture outputs unchanged; mock/HTTP contracts agree; no new workspace-authorisation input trusted. Record any need for protocol changes explicitly; V2 HTTP changes alone do not require movement-protocol changes.

**V2-1B — Approval provenance and historical reads**

- Depends on: V2-1A.
- Owns: `apps/server/src/db/{repo,postgres}.ts` and tests, new `apps/server/src/memory/{history,events}*`, `apps/server/src/receipts/**`, one new provenance/revision migration allocated in V2-1A.
- Work: add direct audit-to-change linkage, revisions and initial history snapshots; guard stale proposals under a target-record lock; record actual committed values. Keep approved/rejected semantics separate. Add scoped historical queries, coverage metadata and conservative legacy backfill. Prepare the atomic job-enqueue seam used by V2-1D.
- Acceptance: tests cover two competing proposals for one record, concurrent approval, retry, rejection, identical events, before/after history boundaries and missing legacy links. No ambiguous historical reconstruction. Existing receipts/demo remain correct.

**V2-1C — Scoped SQL and full-text retrieval**

- Depends on: V2-1B.
- Owns: new `apps/server/src/memory/{documents,links,store,postgres}*`, `apps/server/src/retrieval/**`, new retrieval migrations; the evaluation adapters needed to compare this variant.
- Work: add evidence/document and entity-link storage, bounded structured history/current-state tools, segmentation and full-text search. Apply RLS and source authorisation to candidate reads and evidence expansion. Leave the legacy Ask path intact while running the new retrieval path through the evaluator.
- Acceptance: relevant multi-project evidence is retrieved; unrelated meetings are excluded; ambiguous links are not invented; counts/owners/dates come from structured data; cross-workspace, source-access, private-note and injection tests pass against real local Postgres. Publish gains over the original pipeline before adding vectors.

**V2-1D — Durable indexing and semantic retrieval**

- Depends on: V2-1C; approved embedding provider/configuration and pgvector capability.
- Owns: new `apps/server/src/indexing/**`, `apps/server/src/embeddings/**`, `apps/server/src/retrieval/**` after V2-1C; allocated vector/jobs migrations; transaction-hook changes in the DB/memory stores; lead integration updates to `deps.ts` and `env.ts`.
- Work: implement the transactional indexing queue, bounded processor, embeddings, revision guards, vector retrieval, RRF, deduplication and context limits. Supply deterministic test doubles and explicit degraded-mode behaviour. Add an offline local rebuild command. Compare hybrid quality/latency/cost to full-text; additional reranking stays an optional measured experiment.
- Acceptance: index replay produces no duplicates; stale job results cannot replace newer revisions; source deletion/revocation cannot leak through stale chunks; crashes/retries recover; approval succeeds while the provider is down; no-key demo still passes. Publish live embedding results separately from test doubles.

**Gate V2-G1:** trusted history, permission tests, real Postgres retrieval and indexing recovery pass. Every retrieval variant has a comparable report. If semantic search adds no measured value, report that result and agree whether to revise first-release scope; do not silently declare hybrid retrieval complete.

### Phase 2 — Grounded Ask and first release

**V2-2A — Query planning, resolution and bounded context**

- Depends on: V2-G1.
- Owns: new V2 planner/resolver/context modules under `apps/server/src/ask/v2/**`, related `apps/server/src/llm/**` adapters, retrieval tool additions, and explicitly allocated relationship migrations/store extensions.
- Work: simple fast paths plus typed multi-intent planning; visible-entity aliases and clarification; explicit time ranges; bounded relationship traversal over approved relationships; actor-scoped follow-ups. Add a narrowly approved write path for any genuinely new dependency relationship; inferred relationships cannot become authoritative merely by being indexed.
- Acceptance: planner tools cannot write or escape claims; ambiguous names/relative dates resolve predictably; malicious text cannot select arbitrary operations; context is cleared/revalidated; tool/time/token limits hold; historical/current evidence is requested appropriately.

**V2-2B — Claim-level answers and safe fallback**

- Depends on: V2-2A.
- Owns: V2 answer/validation modules under `apps/server/src/ask/v2/**`, related LLM adapters and fixture behaviours, V2 route implementation and safe metrics modules; lead route/dependency wiring.
- Work: claim/evidence generation, deterministic integrity checks, narrative support checks, partial answers, clarification and abstention. Resolve evidence through authenticated reads. Instrument stages without content logging. Re-check evidence revisions before returning; use bounded re-retrieval or disclose inability to establish a consistent result during concurrent changes.
- Acceptance: valid-but-irrelevant citations fail support tests; unapproved statements cannot become approved dates; unsupported causes/owners are removed; withheld evidence remains withheld; the fixed request budget covers retries and verification. Development metrics pass before a held-out run.

**V2-2C — Ask UI, integration and release evidence**

- Depends on: V2-2B.
- Owns: `apps/web/src/ui/AskPanel.tsx` and adjacent tests, new `apps/web/src/ui/ask/**`, necessary shared panel styling, web API mock/HTTP implementations and contract tests; new `e2e/ask-v2.spec.ts`; `scripts/e2e.mjs` registration if the new spec requires fresh state; release documentation.
- Work: show per-claim citations, source excerpts, actual change history, date range, approval state, missing evidence and clarification choices in the existing panel. Make follow-up references clear. Evidence opens only after permission checks. Use existing record notifications to invalidate affected answer/context state and prompt/refetch appropriately. Run the first-release story in two browsers.
- Acceptance: original `e2e/demo.spec.ts` remains unchanged and passes; second-user approvals are reflected; pending/rejected/stale evidence is labelled correctly; mock/offline mode works. Capture and compare screenshots at the existing review viewport and test viewport. Run the frozen held-out evaluation and publish complete results.

**Gate V2-G2 — First release:** the section 2 experience passes on the multi-project corpus, quality/budget targets frozen at V2-G0 are met, permission/history cases pass, and original behaviour remains reproducible. A demo-only fixture run cannot close the live-quality gate. This is a local release candidate; public deployment remains separately authorised.

### Phase 3 — Reliable meeting extraction

**V2-3A — Evidence-backed proposals from arbitrary transcripts**

- Depends on: V2-G2 and Phase 3 approval.
- Owns: `apps/server/src/meetings/**`, extraction adapters, `apps/web/src/ui/ApprovalsPanel.tsx` and adjacent evidence components/tests, indexing hooks and new meeting e2e coverage. Shared extraction/proposal contract changes, migrations and route edits are lead-owned approved extensions.
- Work: extend existing ingestion with evidence spans and speaker-aware segments; separate suggestions, decisions and commitments; resolve aliases, detect duplicates and conflicting proposals; ask for missing owner/date clarification. Link approved changes to indexed evidence through the existing transaction path. Reuse Phase 1 stale-approval protection.
- Acceptance: field-aware extraction evaluation meets the agreed target on unseen transcripts; unknown owners/dates are not invented; proposals quote actual supplied text; duplicates and stale approvals are controlled; exact four-change Acme fixture output and original demo remain unchanged. Provider failure yields the existing explicit fallback. Audio/STT is not implicitly included.

**Gate V2-G3:** real transcript intelligence is supported by extraction and approval evidence, with no autonomous operational writes.

### V2-3B — Live meeting capture

On 13 December the owner clarified that the intended source of meeting intelligence is a live in-app call. [V2-3B](v2/PHASE_3B_LIVE_MEETINGS.md) extends V2-3A with automatic transcript capture. It is independent of Phase 4 profiling. Require a real two-participant call before claiming live meeting readiness. Paste remains available for imports and recovery. Hosting, transcription service and implementation approval are separate decisions.

### Phase 4 — Measured performance engineering

**V2-4A — Profile, select and verify optimisations**

The owner set a 100-person total ceiling for one office on 13 December 2026. [The combined workload](v2/ONE_OFFICE_100.md) includes concurrent meetings, saving, approvals and project retrieval during movement. Multi-office deployment and horizontal scaling are deferred.

- The owner approved Phase 4 on 13 December 2026 following the G3 review. Begin measurement while formal G3 acceptance remains open. Preserve the outstanding G2 and G3 checks for release review.
- Owns initially: benchmark tooling and reports. Each product optimisation needs a small assigned package naming its exact room/net/scene/asset/query files before edits.
- Work: load-test 10/25/50/100 clients; record CPU, memory, bandwidth, tick/update latency, reconnect and degraded-network behaviour. Profile rendering on named ordinary hardware: frame-time percentiles, FPS, draw calls, loading time, transferred assets and memory where available. Measure AI/database latency, indexing contention and cost. Use these results to choose batching, caching, query/index changes, instancing, asset compression or other justified work.
- Acceptance: before/after runs use the same hardware/scenario; failures and maximum sustainable load are reported; correctness/visual gates still pass. A reconnect within the existing window is distinguished from a server restart requiring reauthentication/rejoin. Restart persistence beyond the current design requires its own contract decision. Headless software-rendered FPS is never presented as a laptop GPU benchmark.

**Gate V2-G4:** reproducible measurements support every claimed optimisation and expose remaining limits. No requirement to implement every optimisation named in the source roadmap.

### Phase 5 — Production verification and publication

**V2-5A — Release hardening, deployment and demonstration**

- Depends on: V2-G4, Phase 5 approval and owner-approved hosted configuration.
- Owns: release docs, new CI configuration, scoped deployment/config changes and required security regression tests. Product fixes found here receive explicit file ownership.
- Work: repeat permission/revocation, injection, timeout, rate-limit, recovery and dependency checks. Configure CI for deterministic checks and mandatory local-Postgres tests; live evaluation is opt-in with controlled spend. Verify hosted auth/persistence, migration/backfill/index rebuild, backup/rollback, health reporting and two-browser rehearsal before deployment. Publish sanitised reproducible benchmarks and record the improved demo.
- Acceptance: real-user use requires authenticated identities and persistent Postgres; old fast-mode deployment is not evidence of production readiness. The owner authorises each hosted migration/deploy. Repository and people-asset licensing remain respected; public benchmark artifacts contain no secrets, private records or raw restricted assets. Resume claims match completed measurements.

**Gate V2-G5:** approved deployed configuration, rehearsal, recovery evidence, known limitations and benchmark claims are reviewed.

Critical path to the first release: `V2-0A → V2-0B → V2-G0 → V2-1A → V2-1B → V2-1C → V2-1D → V2-G1 → V2-2A → V2-2B → V2-2C → V2-G2`. Calendar estimates follow the baseline and provider decisions; the source roadmap's priority labels are not delivery estimates.

## 7. Verification and execution rules

Existing commands remain the baseline: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, `pnpm test:e2e`, and exercising changed behaviour through `pnpm dev`. Database work additionally uses local Supabase and explicit integration/RLS results. The current Postgres suite can skip when the database is unavailable; a green aggregate run with that skip cannot close a database or permissions gate.

Use the existing e2e fresh-state mechanism for specs that mutate seeded data. Do not weaken or delete tests, and preserve the original demo spec. Evaluation scripts are proposed deliverables, not commands already available today. Commands and model options are verified against installed tooling when implemented.

Use `codex/v2-<package>` branches and package worktrees when needed. Preserve baseline files and unrelated user edits. Only the assigned lead resets the local database or merges packages. Do not push, deploy, change hosted settings or spend against a new service merely because the roadmap mentions it.

At package completion, use the checkpoint report format in AGENTS.md, including exact checks, data/model/index versions, deviations, files outside ownership and next work not started. No package or gate is passed on stale handoff results, skipped required tests or unverified provider behaviour.

## 8. Decisions before dependent work

| Decision | Recommendation in this draft | Needed by |
|---|---|---|
| First V2 outcome | Trustworthy multi-project and historical Ask | Direction agreed on 2026-11-26 |
| Relationship to USP A | Prioritise V2 intelligence; retain other USP A items as separately gated backlog | Approval of this plan |
| Start of implementation | Start Phase 0 only after review of this document | V2-0A |
| Evaluation targets and budgets | Use section 5; freeze coverage, latency and cost budgets after baseline | V2-G0 |
| Generation/embedding provider | Keep existing generation interface; choose and verify an embedding provider/model/dimension without assuming the current provider supports it | Live baseline for generation; V2-1D for embeddings |
| Spend and data handling | Synthetic data for evaluation; agree an explicit evaluation/indexing budget and permitted provider use | Any chargeable evaluation/indexing |
| Contract and dependency exceptions | Lead approves exact schema, architecture, extension and dependency changes described in V2-1A | V2-1A |
| Hosted mode and deployment | Read-only inspection can establish current configuration; real auth and persistent Postgres before real-team use; explicit hosted-change/deploy approval | Any hosted mutation/deployment, V2-5A |

No new provider account, public deployment or production migration is needed to review this plan. The next implementation action, once authorised, is V2-0A; no implementation package has started.
