/**
 * Separately labelled challenge cases (Phase 2 slice): natural paraphrases,
 * relational reversals, revised counts, pending-vs-approved traps,
 * unrelated meetings and multi-turn follow-ups. These run ONLY on the
 * injected-model path (scripted llm outputs); they are never part of the
 * frozen held-out set and never claim live-model quality.
 */
import type { AuthClaims } from "@office/shared";
import { askV2Question } from "../ask/v2/pipeline.js";
import { EvalRepo, toUuid } from "./repo.js";
import { ingestCorpus } from "./v2run.js";
import type { EvalCorpus } from "./types.js";

export type ChallengeExpect = {
  kind: "answer" | "partial" | "abstained" | "clarification";
  /** Regexes the answer text must contain. */
  mustContain: string[];
  /** Regexes that must NOT appear in the answer text. */
  forbid: string[];
};

export interface ChallengeCase {
  id: string;
  split: "challenge";
  question: string;
  workspaceId?: string;
  priorTurns?: string[];
  /** Scripted model plan (null = no plan call). */
  plan: unknown;
  /** Scripted model output (null = deterministic only). */
  model: ((prompt: { question: string }) => unknown) | null;
  expect: ChallengeExpect;
}

function claimsOn(claim: unknown, refType: string, refId: string): { text: string; evidence: unknown[] } | null {
  void claim;
  void refType;
  void refId;
  return null;
}
void claimsOn;

export async function runChallenge(
  item: ChallengeCase,
  corpus: EvalCorpus,
  workspaceId = item.workspaceId ?? "ws-eval-01",
): Promise<{ kind: string; answer: string }> {
  const repo = new EvalRepo(corpus);
  const actor = corpus.people.find((p) => p.workspaceId === workspaceId)!;
  const claims: AuthClaims = { userId: actor.id, name: actor.name, workspaceId };
  const store = await ingestCorpus(corpus, claims);
  const llm = item.model
    ? {
        extractMeeting: async () => ({}),
        answer: async () => ({}),
        plan: item.plan == null ? undefined : async () => structuredClone(item.plan),
        answerV2: async (prompt: { question: string }) => structuredClone(item.model!(prompt)),
      }
    : undefined;
  const result = await askV2Question({
    repo,
    store,
    claims,
    llm: llm as never,
    question: item.question,
    priorTurns: item.priorTurns ?? [],
    asOf: "2026-11-01",
    now: Date.parse("2026-11-01T12:00:00Z"),
  });
  return {
    kind: result.kind,
    answer: result.kind === "clarification" ? result.question : result.answer,
  };
}

/** Evidence runners model outputs as typed assertions (no prose). */
function modelForAssertions(
  assertions: unknown[],
): (prompt: { question: string }) => unknown {
  return () => ({ assertions: structuredClone(assertions) });
}

export function buildChallengeCases(): ChallengeCase[] {
  const prj = (id: string): string => toUuid(id);
  const M = (id: string): string => toUuid(id);
  const T = (id: string): string => toUuid(id);
  const C = (id: string): string => toUuid(id);
  const MEET = (id: string): string => toUuid(id);
  return [
    {
      id: "c01-negation",
      split: "challenge",
      question: "What is the status of Acme Payments Integration?",
      plan: null,
      model: modelForAssertions([
        { kind: "date", subjectKind: "milestone", subjectId: M("eval-milestone-01"), value: "2026-11-22", negated: true, evidence: [{ sourceType: "milestone", sourceId: M("eval-milestone-01"), revision: 1 }] },
      ]),
      expect: { kind: "answer", mustContain: ["Go-live is 2026-11-22"], forbid: ["not 2026-11-22"] },
    },
    {
      id: "c02-reversed-dates",
      split: "challenge",
      question: "What changed for Acme Payments Integration since last month?",
      plan: null,
      model: modelForAssertions([
        { kind: "approvedChange", subjectKind: "milestone", subjectId: M("eval-milestone-01"), changeId: C("eval-change-01"), before: "2026-11-22", after: "2026-11-01", evidence: [{ sourceType: "change", sourceId: C("eval-change-01"), revision: 2 }] },
      ]),
      expect: { kind: "answer", mustContain: ["2026-11-01", "2026-11-22"], forbid: ["from 2026-11-22 to 2026-11-01"] },
    },
    {
      id: "c03-invented-count",
      split: "challenge",
      question: "How many open tasks does Acme Payments Integration have?",
      plan: null,
      model: modelForAssertions([
        { kind: "count", subjectKind: "project", subjectId: prj("eval-project-01"), value: 99, evidence: [{ sourceType: "project", sourceId: prj("eval-project-01"), revision: 1 }] },
      ]),
      expect: { kind: "answer", mustContain: ["has 3 open tasks"], forbid: ["99 open tasks"] },
    },
    {
      id: "c04-pending-as-approved",
      split: "challenge",
      question: "When is the approved go-live for Acme Payments Integration?",
      plan: null,
      model: modelForAssertions([
        { kind: "date", subjectKind: "milestone", subjectId: M("eval-milestone-01"), value: "2026-11-29", evidence: [{ sourceType: "milestone", sourceId: M("eval-milestone-01"), revision: 1 }] },
      ]),
      expect: { kind: "answer", mustContain: ["approved", "2026-11-22"], forbid: ["approved Go-live is 2026-11-29"] },
    },
    {
      id: "c05-unrelated-meeting",
      split: "challenge",
      question: "Why is Acme Payments Integration delayed?",
      plan: null,
      model: modelForAssertions([
        { kind: "statement", subjectKind: "meeting", subjectId: MEET("eval-meeting-013"), excerpt: "untouched work discussion", evidence: [{ sourceType: "meeting", sourceId: MEET("eval-meeting-013"), revision: 1 }] },
      ]),
      expect: { kind: "answer", mustContain: ["Blocked: payment gateway API delayed"], forbid: ["untouched work discussion"] },
    },
    {
      id: "c06-plan-comparison",
      split: "challenge",
      question: "Compare Acme Payments Integration and Acme Billing Portal on milestone timing.",
      plan: {
        intents: ["comparison"],
        operations: ["structured_current"],
        entities: [{ kind: "project", id: "ignored" }],
        limit: 10,
      },
      model: null,
      expect: { kind: "answer", mustContain: ["Go-live is 2026-11-22"], forbid: [] },
    },
    {
      id: "c07-plan-multi-intent",
      split: "challenge",
      question: "Who owns open work and what changed for Acme Payments Integration?",
      plan: {
        intents: ["owner_lookup", "history_change"],
        operations: ["structured_current", "structured_history"],
        entities: [],
        limit: 10,
      },
      model: null,
      expect: { kind: "answer", mustContain: ["owned by"], forbid: [] },
    },
    {
      id: "c08-plan-paraphrase",
      split: "challenge",
      question: "When does Globex CRM go live?",
      workspaceId: "ws-eval-02",
      plan: {
        intents: ["project_status"],
        operations: ["structured_current"],
        entities: [],
        limit: 10,
      },
      model: null,
      expect: { kind: "answer", mustContain: ["Go-live is 2026-11-22"], forbid: [] },
    },
    {
      id: "c09-multiturn-owner",
      split: "challenge",
      question: "Who owns it?",
      priorTurns: ["What is the status of Acme Payments Integration?"],
      plan: {
        intents: ["owner_lookup"],
        operations: ["structured_current"],
        entities: [],
        limit: 10,
      },
      model: null,
      expect: { kind: "answer", mustContain: ["owned by"], forbid: [] },
    },
    {
      id: "c10-valid-model-paraphrase",
      split: "challenge",
      question: "What is the status of Acme Payments Integration?",
      plan: null,
      model: () => ({
        assertions: [
          {
            kind: "date", subjectKind: "milestone", subjectId: M("eval-milestone-01"), value: "2026-11-22",
            evidence: [
              { sourceType: "project", sourceId: prj("eval-project-01"), revision: 1 },
              { sourceType: "milestone", sourceId: M("eval-milestone-01"), revision: 1 },
            ],
          },
        ],
      }),
      expect: { kind: "answer", mustContain: ["Go-live is 2026-11-22"], forbid: [] },
    },
    {
      id: "c11-no-excessive-refusal",
      split: "challenge",
      question: "When is the Globex CRM milestone due?",
      workspaceId: "ws-eval-02",
      plan: {
        intents: ["project_status"],
        operations: ["structured_current"],
        entities: [],
        limit: 10,
      },
      model: modelForAssertions([
        { kind: "date", subjectKind: "milestone", subjectId: M("eval-milestone-05"), value: "2026-11-22", evidence: [{ sourceType: "milestone", sourceId: M("eval-milestone-05"), revision: 1 }] },
      ]),
      expect: { kind: "answer", mustContain: ["Go-live is 2026-11-22"], forbid: [] },
    },
    {
      id: "c12-validated-count-paraphrase",
      split: "challenge",
      question: "How many open tasks does Globex CRM have?",
      workspaceId: "ws-eval-02",
      plan: null,
      model: modelForAssertions([
        { kind: "count", subjectKind: "project", subjectId: prj("eval-project-05"), value: 3, evidence: [{ sourceType: "project", sourceId: prj("eval-project-05"), revision: 1 }] },
      ]),
      expect: { kind: "answer", mustContain: ["has 3 open tasks"], forbid: [] },
    },
    {
      id: "c13-99-tasks-no-qualifier",
      split: "challenge",
      question: "What is the workload of Globex CRM?",
      workspaceId: "ws-eval-02",
      plan: null,
      model: modelForAssertions([
        { kind: "count", subjectKind: "project", subjectId: prj("eval-project-05"), value: 99, evidence: [{ sourceType: "project", sourceId: prj("eval-project-05"), revision: 1 }] },
      ]),
      // No planner intent and no deterministic grammar: honest abstain (no count is shown).
      expect: { kind: "abstained", mustContain: [], forbid: ["99"] },
    },
    {
      id: "c14-negated-count-rejected",
      split: "challenge",
      question: "How many open tasks does Globex CRM have?",
      workspaceId: "ws-eval-02",
      plan: null,
      model: modelForAssertions([
        { kind: "count", subjectKind: "project", subjectId: prj("eval-project-05"), value: 3, negated: true, evidence: [{ sourceType: "project", sourceId: prj("eval-project-05"), revision: 1 }] },
      ]),
      expect: { kind: "answer", mustContain: ["has 3 open tasks"], forbid: ["does not have 3"] },
    },
    {
      id: "c15-wrong-owner",
      split: "challenge",
      question: "Who owns the open work on Globex CRM?",
      workspaceId: "ws-eval-02",
      plan: null,
      model: modelForAssertions([
        { kind: "owner", subjectKind: "task", subjectId: T("eval-task-14"), ownerId: "eval-person-99", evidence: [{ sourceType: "task", sourceId: T("eval-task-14"), revision: 1 }] },
      ]),
      expect: { kind: "answer", mustContain: ["owned by"], forbid: ["eval-person-99"] },
    },
    {
      id: "c16-swapped-count-value",
      split: "challenge",
      question: "How many open tasks does Acme Billing Portal have?",
      plan: null,
      model: modelForAssertions([
        { kind: "count", subjectKind: "project", subjectId: prj("eval-project-03"), value: 42, evidence: [{ sourceType: "project", sourceId: prj("eval-project-03"), revision: 1 }] },
      ]),
      expect: { kind: "answer", mustContain: ["has 3 open tasks"], forbid: ["42"] },
    },
  ];
}
