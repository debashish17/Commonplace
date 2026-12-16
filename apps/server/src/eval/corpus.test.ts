import { describe, expect, it } from "vitest";
import {
  EVAL_CATEGORIES,
  EVAL_CATEGORY_COUNTS,
  EVAL_REFERENCE_CLOCK,
  EVAL_TIMEZONE,
} from "./types.js";
import { buildCorpus, buildQuestionSet, corpusHash } from "./corpus.js";

describe("V2-0B synthetic corpus fixtures", () => {
  it("meets the published minimum sizes", () => {
    const corpus = buildCorpus();
    expect(corpus.workspaces.length).toBeGreaterThanOrEqual(3);
    expect(corpus.accounts.length).toBeGreaterThanOrEqual(5);
    expect(corpus.projects.length).toBeGreaterThanOrEqual(10);
    expect(corpus.people.length).toBeGreaterThanOrEqual(12);
    expect(corpus.meetings.length).toBeGreaterThanOrEqual(200);
    const { questions } = buildQuestionSet(corpus);
    expect(questions.length).toBe(120);
  });

  it("is deterministic: the same seed gives the same hash and names", () => {
    const first = buildCorpus();
    const second = buildCorpus();
    expect(corpusHash(second)).toBe(corpusHash(first));
    expect(second.accounts.map((a) => a.id)).toEqual(first.accounts.map((a) => a.id));
  });

  it("keeps every relationship inside the same workspace (no cross-workspace links)", () => {
    const corpus = buildCorpus();
    const accountWs = new Map(corpus.accounts.map((a) => [a.id, a.workspaceId]));
    const projectWs = new Map(corpus.projects.map((p) => [p.id, p.workspaceId]));
    const personWs = new Map(corpus.people.map((p) => [p.id, p.workspaceId]));
    for (const project of corpus.projects) {
      expect(accountWs.get(project.accountId)).toBe(project.workspaceId);
    }
    for (const item of [...corpus.milestones, ...corpus.tasks]) {
      expect(item.workspaceId).toBe(projectWs.get(item.projectId));
    }
    for (const item of corpus.commitments) {
      expect(item.workspaceId).toBe(accountWs.get(item.accountId));
    }
    for (const meeting of corpus.meetings) {
      for (const projectId of meeting.linkedProjectIds) {
        expect(projectWs.get(projectId)).toBe(meeting.workspaceId);
      }
      for (const accountId of meeting.linkedAccountIds) {
        expect(accountWs.get(accountId)).toBe(meeting.workspaceId);
      }
    }
    for (const change of corpus.changes) {
      expect(projectWs.get(change.projectId)).toBe(change.workspaceId);
    }
    for (const person of corpus.people) {
      expect(personWs.get(person.id)).toBeDefined();
    }
  });

  it("publishes the exact dev/held-out split and category counts", () => {
    const corpus = buildCorpus();
    const { questions, labels } = buildQuestionSet(corpus);
    expect(questions.filter((q) => q.split === "dev")).toHaveLength(80);
    expect(questions.filter((q) => q.split === "held-out")).toHaveLength(40);
    for (const category of EVAL_CATEGORIES) {
      expect(
        questions.filter((q) => q.category === category && q.split === "dev"),
      ).toHaveLength(EVAL_CATEGORY_COUNTS[category].dev);
      expect(
        questions.filter((q) => q.category === category && q.split === "held-out"),
      ).toHaveLength(EVAL_CATEGORY_COUNTS[category].heldOut);
    }
    expect(new Set(questions.map((q) => q.id)).size).toBe(120);
    expect(labels.map((l) => l.id)).toEqual(questions.map((q) => q.id));
  });

  it("carries the injected clock and timezone on every question", () => {
    const { questions } = buildQuestionSet(buildCorpus());
    for (const q of questions) {
      expect(q.referenceClock).toBe(EVAL_REFERENCE_CLOCK);
      expect(q.timezone).toBe(EVAL_TIMEZONE);
    }
  });

  it("includes ambiguous names, conflicting history and private records", () => {
    const corpus = buildCorpus();
    const names = corpus.accounts.map((a) => a.name.toLowerCase());
    expect(names.some((n) => n.includes("acme corp"))).toBe(true);
    expect(names.some((n) => n.includes("acme holdings"))).toBe(true);
    expect(corpus.meetings.some((m) => m.ambiguous)).toBe(true);
    expect(corpus.changes.some((c) => c.status === "pending")).toBe(true);
    expect(corpus.changes.some((c) => c.status === "rejected")).toBe(true);
    expect(corpus.changes.some((c) => c.status === "approved")).toBe(true);
    expect(corpus.notes.length).toBeGreaterThan(0);
    expect(corpus.notes.every((n) => n.private === true && n.indexed === false)).toBe(true);
  });

  it("keeps labels separate from model input", () => {
    const { questions, labels } = buildQuestionSet(buildCorpus());
    for (const q of questions as unknown as Record<string, unknown>[]) {
      expect("expectedIntent" in q).toBe(false);
      expect("acceptableEvidenceGroups" in q).toBe(false);
      expect("expectedFacts" in q).toBe(false);
      expect("forbiddenClaims" in q).toBe(false);
    }
    const byId = new Map(questions.map((q) => [q.id, q]));
    for (const label of labels) {
      const q = byId.get(label.id) as unknown as Record<string, unknown>;
      expect(q["category"]).toBeDefined();
      expect(["answer", "clarification", "abstain"]).toContain(label.expectedAnswerKind);
      if (label.expectedAnswerKind === "abstain") {
        expect(label.acceptableEvidenceGroups).toEqual([]);
      }
    }
  });
});

describe("V2-0B R2/R3/R4 regression — corpus integrity", () => {
  it("R2: owners, proposers, approvers, meetings and actors stay in-workspace", () => {
    const corpus = buildCorpus();
    const personWs = new Map(corpus.people.map((p) => [p.id, p.workspaceId]));
    for (const task of corpus.tasks) {
      expect(personWs.get(task.ownerId), `task ${task.id} owner`).toBe(task.workspaceId);
    }
    const meetingWs = new Map(corpus.meetings.map((m) => [m.id, m.workspaceId]));
    for (const change of corpus.changes) {
      expect(personWs.get(change.proposedBy), `change ${change.id} proposer`).toBe(change.workspaceId);
      if (change.approvedBy !== null) {
        expect(personWs.get(change.approvedBy), `change ${change.id} approver`).toBe(change.workspaceId);
      }
      if (change.meetingId !== null) {
        expect(meetingWs.get(change.meetingId), `change ${change.id} meeting`).toBe(change.workspaceId);
      }
    }
    const { questions } = buildQuestionSet(corpus);
    for (const q of questions) {
      expect(personWs.get(q.actorId), `question ${q.id} actor`).toBe(q.workspaceId);
    }
  });

  it("R2: every gold evidence reference is inside the question workspace", () => {
    const corpus = buildCorpus();
    const { questions, labels } = buildQuestionSet(corpus);
    const wsOf = new Map<string, string>();
    for (const a of corpus.accounts) wsOf.set(a.id, a.workspaceId);
    for (const p of corpus.projects) wsOf.set(p.id, p.workspaceId);
    for (const m of corpus.milestones) wsOf.set(m.id, m.workspaceId);
    for (const t of corpus.tasks) wsOf.set(t.id, t.workspaceId);
    for (const c of corpus.commitments) wsOf.set(c.id, c.workspaceId);
    for (const m of corpus.meetings) wsOf.set(m.id, m.workspaceId);
    for (const c of corpus.changes) wsOf.set(c.id, c.workspaceId);
    // Change IDs are not in wsOf via meetings loop; add them explicitly.
    const byId = new Map(questions.map((q) => [q.id, q]));
    for (const label of labels) {
      const q = byId.get(label.id);
      if (!q) continue;
      for (const group of label.acceptableEvidenceGroups) {
        for (const id of group) {
          expect(wsOf.get(id), `${label.id} gold ${id}`).toBe(q.workspaceId);
        }
      }
      for (const group of label.factEvidence ?? []) {
        for (const id of group) {
          expect(wsOf.get(id), `${label.id} fact-evidence ${id}`).toBe(q.workspaceId);
        }
      }
    }
  });

  it("R3: dev and held-out share no exact context and no project family", () => {
    const { questions } = buildQuestionSet(buildCorpus());
    const contexts = questions.map((q) => `${q.question}|${q.workspaceId}|${q.actorId}|${q.referenceClock}|${JSON.stringify(q.priorTurns ?? [])}`);
    expect(new Set(contexts).size).toBe(120);
    const devProjects = new Set(
      questions.filter((q) => q.split === "dev").map((q) => {
        // Project from expected entity is not in the question; use label join below.
        return q.workspaceId;
      }),
    );
    void devProjects;
    // Join labels for entity-level disjointness.
    const corpus = buildCorpus();
    const { labels } = buildQuestionSet(corpus);
    const labelById = new Map(labels.map((l) => [l.id, l]));
    const devEntities = new Set<string>();
    const heldEntities = new Set<string>();
    for (const q of questions) {
      const l = labelById.get(q.id);
      if (!l || !l.expectedEntities.projectId) continue;
      if (q.split === "dev") devEntities.add(l.expectedEntities.projectId);
      else heldEntities.add(l.expectedEntities.projectId);
    }
    for (const id of devEntities) {
      expect(heldEntities.has(id), `project ${id} in both splits`).toBe(false);
    }
    void corpus;
  });

  it("R4: blocker histories, multi-intent, follow-ups and denial scenarios exist", () => {
    const corpus = buildCorpus();
    const { questions, labels } = buildQuestionSet(corpus);
    const labelById = new Map(labels.map((l) => [l.id, l]));
    // Evidenced blockers: blocked tasks + cause-bearing transcripts.
    const blocked = corpus.tasks.filter((t) => (t.blockedReason ?? "").length > 0);
    expect(blocked.length).toBeGreaterThanOrEqual(3);
    expect(corpus.meetings.some((m) => /blocked because/i.test(m.transcript))).toBe(true);
    // Multi-intent: at least one label with two or more independent facts.
    expect(labels.some((l) => l.expectedFacts.length >= 2)).toBe(true);
    // Follow-ups: approval-provenance labels expecting a person.
    expect(labels.some((l) => l.expectedIntent.includes("approve"))).toBe(true);
    // Denial scenarios: cross-workspace + private-note abstains with empty groups.
    const abstainLabels = questions
      .filter((q) => q.category === "abstain_unanswerable")
      .map((q) => labelById.get(q.id));
    const questionById = new Map(questions.map((q) => [q.id, q]));
    const abstainTexts = abstainLabels
      .filter((l) => l !== undefined)
      .map((l) => questionById.get(l.id)?.question ?? "");
    expect(abstainTexts.some((t) => /private note/i.test(t))).toBe(true);
    // Malicious source text is retrievable: injection meetings exist and link to a project.
    expect(corpus.meetings.some((m) => m.transcript.includes("[eval-injection]") && m.linkedProjectIds.length > 0)).toBe(true);
  });

  it("R4 rereview: owner gold requires every relevant owner", () => {
    const corpus = buildCorpus();
    const { questions, labels } = buildQuestionSet(corpus);
    const labelById = new Map(labels.map((l) => [l.id, l]));
    for (const q of questions.filter((q) => q.category === "owner_lookup")) {
      const label = labelById.get(q.id);
      expect(label).toBeDefined();
      const projectId = label?.expectedEntities.projectId ?? "";
      const owners = new Set(
        corpus.tasks
          .filter((t) => t.projectId === projectId && t.status !== "done")
          .map((t) => t.ownerId),
      );
      const facts = label?.expectedFacts ?? [];
      for (const owner of owners) {
        expect(facts.some((f) => f.includes(owner)), `${q.id} missing owner ${owner}`).toBe(true);
      }
    }
  });

  it("R4 rereview: factEvidence is parallel to expectedFacts on answer labels", () => {
    const { labels } = buildQuestionSet(buildCorpus());
    for (const label of labels.filter((l) => l.expectedAnswerKind === "answer")) {
      expect(label.factEvidence.length, `${label.id} alignment`).toBe(label.expectedFacts.length);
    }
  });

  it("R4 rereview: multi-intent templates ask for every required intent", () => {
    const corpus = buildCorpus();
    const { questions, labels } = buildQuestionSet(corpus);
    const labelById = new Map(labels.map((l) => [l.id, l]));
    for (const q of questions.filter((x) => x.category === "current_status")) {
      const label = labelById.get(q.id);
      if (label?.expectedIntent !== "multi_status_owner_history") continue;
      expect(q.question.toLowerCase(), `${q.id} template`).toMatch(/status/);
      expect(q.question.toLowerCase(), `${q.id} template`).toMatch(/owner|own/);
      expect(q.question.toLowerCase(), `${q.id} template`).toMatch(/change|history/);
    }
    void corpus;
  });

  it("R4 rereview: follow-ups carry a prior turn and anaphoric reference", () => {
    const { questions, labels } = buildQuestionSet(buildCorpus());
    const labelById = new Map(labels.map((l) => [l.id, l]));
    const followUps = questions.filter(
      (q) => labelById.get(q.id)?.expectedIntent.includes("approve"),
    );
    expect(followUps.length).toBeGreaterThan(0);
    for (const q of followUps) {
      expect(q.priorTurns, `${q.id} prior`).toBeDefined();
      expect(q.priorTurns?.length ?? 0).toBeGreaterThan(0);
      expect(q.question).toMatch(/that change/);
    }
  });
});
