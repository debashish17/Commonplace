/** V2-0B evaluation corpus types and frozen counts (Phase 0, task 0B.1). */

export const EVAL_SEED = 20261127;
export const EVAL_REFERENCE_CLOCK = "2026-11-01T12:00:00Z";
export const EVAL_TIMEZONE = "UTC";
export const EVAL_SCORER_VERSION = "v0-corpus-4";
export const EVAL_DATASET_VERSION = "v2-corrected-20261127";

export const EVAL_CATEGORIES = [
  "current_status",
  "owner_lookup",
  "history_change",
  "why_delayed",
  "pending_vs_approved",
  "rejected_proposal",
  "ambiguous_clarification",
  "abstain_unanswerable",
] as const;

export type EvalCategory = (typeof EVAL_CATEGORIES)[number];

/** Exact published category counts (dev / held-out). Totals: 80 / 40 = 120. */
export const EVAL_CATEGORY_COUNTS: Record<EvalCategory, { dev: number; heldOut: number }> = {
  current_status: { dev: 20, heldOut: 10 },
  owner_lookup: { dev: 12, heldOut: 6 },
  history_change: { dev: 16, heldOut: 8 },
  why_delayed: { dev: 8, heldOut: 4 },
  pending_vs_approved: { dev: 8, heldOut: 4 },
  rejected_proposal: { dev: 4, heldOut: 2 },
  ambiguous_clarification: { dev: 4, heldOut: 2 },
  abstain_unanswerable: { dev: 8, heldOut: 4 },
};

export interface EvalWorkspace {
  id: string;
  name: string;
  timezone: string;
}

export interface EvalAccount {
  id: string;
  workspaceId: string;
  name: string;
}

export interface EvalProject {
  id: string;
  workspaceId: string;
  accountId: string;
  name: string;
}

export interface EvalPerson {
  id: string;
  workspaceId: string;
  name: string;
}

export interface EvalMilestone {
  id: string;
  workspaceId: string;
  projectId: string;
  name: string;
  targetDate: string;
  ownerId: string;
}

export interface EvalTask {
  id: string;
  workspaceId: string;
  projectId: string;
  accountId: string;
  title: string;
  ownerId: string;
  status: "todo" | "doing" | "done";
  blockedReason: string | null;
}

export interface EvalCommitment {
  id: string;
  workspaceId: string;
  accountId: string;
  text: string;
  dueDate: string;
}

export interface EvalMeeting {
  id: string;
  workspaceId: string;
  zoneId: string;
  summary: string;
  transcript: string;
  decisions: string[];
  linkedProjectIds: string[];
  linkedAccountIds: string[];
  ambiguous: boolean;
  occurredAt: string;
}

export interface EvalNote {
  id: string;
  workspaceId: string;
  ownerId: string;
  text: string;
  private: true;
  indexed: false;
}

export interface EvalChange {
  id: string;
  workspaceId: string;
  projectId: string;
  kind: "milestone_date" | "task_reassign" | "commitment_update";
  status: "approved" | "pending" | "rejected";
  before: string;
  after: string;
  proposedBy: string;
  approvedBy: string | null;
  decidedAt: string | null;
  meetingId: string | null;
}

export interface EvalCorpus {
  seed: number;
  referenceClock: string;
  workspaces: EvalWorkspace[];
  accounts: EvalAccount[];
  projects: EvalProject[];
  people: EvalPerson[];
  milestones: EvalMilestone[];
  tasks: EvalTask[];
  commitments: EvalCommitment[];
  meetings: EvalMeeting[];
  notes: EvalNote[];
  changes: EvalChange[];
}

export type EvalSplit = "dev" | "held-out";
export type ExpectedAnswerKind = "answer" | "clarification" | "abstain";

/** Model-visible question input only (no scoring fields). */
export interface EvalQuestion {
  id: string;
  split: EvalSplit;
  category: EvalCategory;
  actorId: string;
  workspaceId: string;
  referenceClock: string;
  timezone: string;
  question: string;
  /** Prior user turns for conversational follow-ups (empty/undefined otherwise). */
  priorTurns?: string[];
}

/** Scoring-only label; never fed to the model. */
export interface EvalLabel {
  id: string;
  expectedIntent: string;
  expectedEntities: {
    projectId: string | null;
    accountId: string | null;
    personId: string | null;
  };
  acceptableEvidenceGroups: string[][];
  expectedFacts: string[];
  /** Parallel to expectedFacts: factEvidence[i] must be cited to support fact i. */
  factEvidence: string[][];
  forbiddenClaims: string[];
  expectedAnswerKind: ExpectedAnswerKind;
}

export interface EvalManifest {
  seed: number;
  referenceClock: string;
  timezone: string;
  scorerVersion: string;
  datasetVersion: string;
  corpusHash: string;
  questionsHash: string;
  labelsHash: string;
  counts: {
    workspaces: number;
    accounts: number;
    projects: number;
    people: number;
    meetings: number;
    notes: number;
    changes: number;
    questions: number;
  };
  categoryCounts: Record<EvalCategory, { dev: number; heldOut: number }>;
}
