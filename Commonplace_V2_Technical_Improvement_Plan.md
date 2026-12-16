# Commonplace V2 — Technical Improvement Plan

**Repository:** [debashish17/meta-virtual](https://github.com/debashish17/meta-virtual)  
**Existing demo:** [Commonplace](https://meta-virtual-office.vercel.app)  
**Status:** Proposed development roadmap; no repository changes have been made.

## Objective

Retain the virtual office concept but evolve the underlying product from a 3D collaborative workspace with an AI assistant into an **intelligent organisational memory and workflow system**.

The 3D office is the interface. The intelligence behind the office should become the main engineering differentiator.

Build incrementally on the existing architecture, preserving human approval, shared schemas, audit receipts, abstention and the deterministic hackathon demo. Prioritise measurable engineering improvements rather than introducing technologies purely for resume keywords.

## 1. Current problems identified

| Current implementation | Limitation |
|---|---|
| Regex-based question classification | Limited understanding of complex and unfamiliar questions |
| Token-based project and account name matching | Weak entity resolution |
| Predefined question categories | Cannot adequately handle multi-intent questions |
| Broad database record retrieval | Retrieves potentially irrelevant records, including unrelated meetings |
| Passing retrieved records to an LLM | Context size and inference cost could grow with organisational data |
| Source ID validation | Confirms sources exist, but not whether they actually support the answer |
| Deterministic meeting demo | Does not demonstrate robust live meeting intelligence |
| Existing multiplayer architecture | Performance and scalability need measured validation |

Repository references:

- [`apps/server/src/ask/classify.ts`](https://github.com/debashish17/meta-virtual/blob/main/apps/server/src/ask/classify.ts)
- [`apps/server/src/ask/retrieve.ts`](https://github.com/debashish17/meta-virtual/blob/main/apps/server/src/ask/retrieve.ts)
- [`apps/server/src/ask/pipeline.ts`](https://github.com/debashish17/meta-virtual/blob/main/apps/server/src/ask/pipeline.ts)
- [`README.md`](https://github.com/debashish17/meta-virtual/blob/main/README.md)

These are findings from the inspected source files and README. Potential performance bottlenecks require runtime profiling; they are not established benchmark results.

## 2. Proposed system architecture

```mermaid
flowchart TD
    UI[Commonplace 3D Office: React, Three.js, Colyseus] --> API[API and authorisation: identity, permissions, rate limits]
    API --> MI[Meeting intelligence: extraction and entity resolution]
    API --> AI[Ask intelligence: query planning and context resolution]
    MI --> AP[Human approval and validated state changes]
    AP --> MEM[(Organisational memory)]
    AI --> HR[Hybrid retrieval: ranking and context assembly]
    MEM --> HR
    HR --> GEN[Grounded answer generation and claim-level verification]
    GEN --> OUT[Answer with evidence or abstention]
    OUT --> EVAL[Evaluation and observability]
    MI -. traces .-> EVAL
    HR -. traces .-> EVAL
    MEM --- PG[PostgreSQL: structured records]
    MEM --- VEC[pgvector: semantic retrieval]
    MEM --- REL[Entity relationships: dependency traversal]
    MEM --- EVT[Event history: decisions and changes]
```

### Core principles

- Meetings are the write path; proposed changes require human approval.
- Organisational memory stores current records, relationships and historical evidence.
- Ask queries use appropriate retrieval methods rather than indiscriminately sending all records to an LLM.
- Answers include supporting evidence or abstain when evidence is insufficient.
- Evaluation and observability measure quality, latency, cost and reliability across the pipeline.

## 3. Upgrade the AI question-answering pipeline

**Priority: P0 — Critical**

Currently, `classify.ts` recognises a handful of question types: `my_day`, `project_status`, `account_status`, `decision_history` and `other`.

Retain deterministic fast paths for simple questions and introduce a structured query planner for complex queries. Do not replace every deterministic operation with an LLM call.

| Component | Required change |
|---|---|
| Query classification | Support multiple intents in one question |
| Entity resolution | Resolve people, projects, accounts, aliases and ambiguous references |
| Temporal understanding | Support last week, previous meeting, historical status and date ranges |
| Query decomposition | Break complex questions into smaller retrieval tasks |
| Conversation context | Understand follow-up questions and references to previous answers |
| Retrieval planning | Select appropriate database or search operations dynamically |

### Example

User asks:

> Why is the Acme integration delayed, who is responsible, and what changed since last week?

The AI should produce an internal retrieval plan resembling:

```json
{
  "intents": [
    "identify_blockers",
    "identify_owners",
    "compare_historical_status"
  ],
  "entity": "Acme Integration",
  "retrieval": [
    "project_status",
    "task_dependencies",
    "meeting_decisions",
    "change_history"
  ],
  "time_range": "last_7_days"
}
```

Execute the plan through validated, permission-aware backend functions rather than allowing the model to execute unrestricted SQL.

## 4. Implement hybrid RAG

**Priority: P0 — Critical**

Replace the current broad record retrieval mechanism. Commonplace has both structured and unstructured organisational information, so a vector-only RAG implementation would not adequately serve both.

```mermaid
flowchart TD
    Q[Query planner] --> S[SQL: tasks, deadlines, owners, status]
    Q --> F[Full-text search: exact names and technical terms]
    Q --> V[Vector search: semantic meaning and context]
    S --> R[Rank fusion and deduplication]
    F --> R
    V --> R
    R --> RR[Reranking and context selection]
    RR --> G[Grounded LLM generation]
```

### Implementation requirements

- [ ] Add pgvector to the existing PostgreSQL infrastructure.
- [ ] Generate embeddings for meeting transcripts, decisions, commitments and relevant notes.
- [ ] Use semantic or topic-based segmentation for transcripts, preserving speakers and timestamps.
- [ ] Implement PostgreSQL full-text search.
- [ ] Combine ranked search results using Reciprocal Rank Fusion (RRF).
- [ ] Evaluate whether an additional reranking model improves retrieval.
- [ ] Enforce a context token budget.
- [ ] Incrementally update embeddings whenever underlying records change.
- [ ] Apply access restrictions before retrieval results reach the model.

Do not embed everything indiscriminately. A question such as how many tasks are overdue is better answered through a structured database query than vector similarity.

## 5. Build organisational memory and relationship-aware retrieval

**Priority: P1 — High**

The system should understand relationships between people, meetings, decisions, projects, tasks and dependencies.

```mermaid
flowchart TD
    M[Meeting] -->|discusses| D[Decision]
    D -->|creates| T[Task]
    D -->|changes| MS[Milestone]
    T -->|assigned to| E[Employee]
    T -->|blocks| MS
    MS -->|affects| P[Project]
```

### Relationship types

| Relationship | Example |
|---|---|
| `ASSIGNED_TO` | Task → Employee |
| `DEPENDS_ON` | Task → Task |
| `BLOCKS` | Task → Milestone |
| `DECIDED_IN` | Decision → Meeting |
| `SUPERSEDES` | New decision → Previous decision |
| `BELONGS_TO` | Task → Project |
| `APPROVED_BY` | Change → Employee |
| `AFFECTS` | Decision → Milestone |

Initially, implement these relationships using PostgreSQL tables and recursive queries. There is no immediate need for Neo4j or a dedicated graph database.

### Temporal memory

Maintain the history of important organisational changes rather than only storing their latest values.

Illustrative Acme integration deadline history:

| Date | Event |
|---|---|
| November 1 | Original deadline established: November 15 |
| November 8 | Vendor API dependency identified as a blocker |
| November 10 | Meeting proposes deadline change to November 22 |
| November 11 | Project owner approves deadline change |

This allows the AI to explain not just what changed, but why it changed and who authorised the change.

## 6. Improve meeting intelligence

**Priority: P1 — High**

The primary workflow is a live meeting inside Commonplace. Participants speak in the room and end the meeting to receive evidence-backed proposals without typing or pasting a transcript. Keep paste for imports and recovery, and the scripted fixture for demos. See [V2-3B live meetings](docs/v2/PHASE_3B_LIVE_MEETINGS.md).

```mermaid
flowchart TD
    A[Meeting audio or transcript] --> B[Speaker-aware transcription]
    B --> C[Decision and action extraction]
    C --> D[Entity resolution and deduplication]
    D --> E[Conflict and permission validation]
    E --> F[Human approval]
    F --> G[Database update and audit receipt]
    G --> H[Incremental memory indexing]
```

Extract structured action items, decisions, blockers, deadlines, commitments, responsible employees and proposed milestone changes.

The system should distinguish:

| Statement | Meaning |
|---|---|
| “We could move the deadline to Friday.” | Suggestion |
| “We have agreed to move the deadline to Friday.” | Decision |
| “I will finish the integration by Friday.” | Commitment |

Every proposed change should include the supporting transcript excerpt. If the AI cannot determine the responsible person or deadline reliably, request clarification rather than inventing values.

Retain the existing approval mechanism. AI-generated proposals must not silently modify organisational records.

## 7. Improve AI reliability and evaluation

**Priority: P0 — Critical**

Implement evaluation infrastructure before significantly changing the AI architecture. Avoid repeating the LLM-VUL experience of strong-looking metrics that do not reflect real-world effectiveness.

Create a representative synthetic organisation with multiple employees, projects, historical decisions, conflicting records, permissions and hundreds of meetings. Evaluate the existing and improved pipelines against the same test cases.

### Initial evaluation targets

| Metric | Proposed target |
|---|---|
| Evaluation questions | 100+ |
| Retrieval Recall@5 | ≥90% |
| Valid citation IDs | 100% |
| Claims supported by cited evidence | ≥95% |
| Correct abstention | ≥95% |
| Structured action extraction F1 | ≥85% |
| Unauthorised data retrieval in tests | 0 |
| Invalid or unauthorised state changes | 0 |
| Response latency | Measure p50 and p95 |
| Inference cost | Measure per query |

**These are proposed initial targets, not existing achievements or guaranteed outcomes.** Zero observed security failures in tests does not establish that the system is universally secure.

### Evaluation scenarios

- [ ] Ambiguous questions.
- [ ] Multi-step questions.
- [ ] Conflicting decisions.
- [ ] Outdated information.
- [ ] Prompt injection attempts.
- [ ] Inaccessible records.
- [ ] Questions that cannot be answered.

### Observability

Implement tracing for each AI request, capturing retrieval results, token usage, tool calls, latency, model version, validation failures and final outcome. Avoid logging sensitive transcript contents or credentials unnecessarily.

Langfuse or OpenTelemetry may be considered for observability, but neither is mandatory.

## 8. Optimise real-time multiplayer systems

**Priority: P1 — High**

Commonplace should remain a strong software engineering project independently of its AI capabilities.

| Area | Improvement |
|---|---|
| State synchronisation | Transmit necessary state changes rather than redundant updates |
| Player movement | Evaluate interpolation and client-side prediction |
| Network efficiency | Measure bandwidth consumption and update frequency |
| Interest management | Limit unnecessary updates for distant avatars |
| Reconnection | Restore authenticated sessions and player state |
| Server authority | Validate movement and important state transitions |
| Load testing | Simulate 10, 25, 50 and 100 concurrent clients |
| Failure recovery | Test disconnects, server restarts and degraded networks |

Profile the existing implementation before changing these components. Some mechanisms may already be implemented adequately.

Record server CPU, memory, network bandwidth, state-update latency and supported concurrent users under clearly documented test conditions.

## 9. Optimise 3D rendering performance

**Priority: P1 — High**

The virtual office should run smoothly on ordinary laptops, not just powerful development machines.

| Optimisation | Purpose |
|---|---|
| Instanced meshes | Reduce draw calls for repeated objects |
| Level of detail (LOD) | Reduce distant-object rendering complexity |
| Frustum culling | Avoid rendering invisible objects |
| Texture compression | Reduce GPU memory and asset download sizes |
| GLTF/GLB optimisation | Reduce 3D model sizes |
| Lazy asset loading | Improve initial loading time |
| Adaptive graphics settings | Support different hardware capabilities |
| React rendering profiling | Eliminate unnecessary component rerenders |
| Spatial partitioning | Optimise proximity checks and collision queries |

Track FPS, frame time, draw calls, initial asset download size, memory usage and loading time before and after each major optimisation.

## 10. Improve production infrastructure

**Priority: P2 — Medium**

Keep the existing TypeScript monorepo. There is no justification for rewriting the entire backend in Python simply because more AI capabilities are being added.

| Retain | Introduce |
|---|---|
| React + TypeScript | pgvector |
| Three.js / React Three Fiber | PostgreSQL full-text search |
| Node.js | Background job processing |
| Colyseus | Embedding provider |
| PostgreSQL / Supabase | Structured AI tools |
| Zod | Evaluation framework |
| Vitest / Playwright | Observability and load testing |

Introduce background workers for transcript processing, embeddings, indexing and other expensive asynchronous operations.

Implement retry policies, idempotent job execution, request timeouts, rate limiting and appropriate caching. Add Redis only if profiling or architectural requirements justify it.

## 11. Implementation roadmap

Break the project into independent milestones so it can progress alongside TT-Scheduler deployment, job applications and interview preparation.

### Phase 0 — Baseline and evaluation

- [ ] Preserve the original hackathon version.
- [ ] Audit existing architecture and tests.
- [ ] Create representative organisational test data.
- [ ] Benchmark the existing AI pipeline.
- [ ] Profile existing multiplayer and rendering performance.

### Phase 1 — Retrieval engine

- [ ] Implement pgvector and document indexing.
- [ ] Add full-text and hybrid retrieval.
- [ ] Implement query planning and entity resolution.
- [ ] Introduce context budgets and ranking.
- [ ] Evaluate against the original pipeline.

### Phase 2 — Organisational intelligence

- [ ] Add entity relationships.
- [ ] Introduce temporal change history.
- [ ] Implement dependency-aware retrieval.
- [ ] Support multi-intent questions.
- [ ] Add claim-level evidence validation.

### Phase 3 — Meeting intelligence

- [ ] Support arbitrary meeting transcripts.
- [ ] Extract structured decisions and actions.
- [ ] Implement conflict detection.
- [ ] Integrate the existing human approval workflow.
- [ ] Index approved organisational changes.

### V2-3B — Live meeting capture

- [ ] Connect real participants in a Commonplace meeting room with visible transcription controls.
- [ ] Finalize speaker-labelled speech once per meeting and send it directly into Phase 3 extraction.
- [ ] Demonstrate a spoken decision through review, approval and a cited Ask answer in two browsers.

### Phase 4 — Performance engineering

- [ ] Multiplayer load testing.
- [ ] Network synchronisation profiling.
- [ ] Reconnection and recovery testing.
- [ ] 3D asset and rendering optimisation.
- [ ] AI latency and cost optimisation.

### Phase 5 — Production readiness

- [ ] Security and permission regression tests.
- [ ] CI/CD and deployment verification.
- [ ] Publish reproducible benchmark results.
- [ ] Update architecture documentation.
- [ ] Record an improved product demo.
- [ ] Update resume achievements.

## 12. Resume impact

Once implemented and benchmarked, Commonplace could potentially appear in all three resumes, emphasising different aspects of the same system.

| Full Stack | General SDE | AI Engineer |
|---|---|---|
| Complex product architecture | Concurrent systems | Hybrid RAG |
| Advanced React and 3D UI | Network optimisation | Agentic tool execution |
| Real-time collaboration | Graph traversal | Semantic retrieval |
| Background workers | Temporal data modelling | Structured extraction |
| Database security | Performance benchmarking | AI evaluation |
| Production deployment | Fault tolerance | Inference optimisation |

Only claim capabilities that have been implemented and verified. Include quantitative achievements only when backed by reproducible measurements.

## 13. What NOT to do

Avoid adding unnecessary microservices, multiple autonomous agents, Kubernetes, a separate graph database, custom model fine-tuning or additional 3D features purely for resume keywords.

Every architectural addition should address an identifiable limitation and produce a measurable improvement.

## Recommended starting point

**Start with Phase 0 and Phase 1.** Establish how well or poorly the existing AI actually performs, then implement hybrid retrieval and compare the results on the same evaluation dataset. This produces concrete engineering evidence rather than another collection of AI features.

The original hackathon implementation should remain reproducible. All performance bottlenecks and evaluation targets still require runtime validation. This document is a proposed plan, not a report of completed development.
