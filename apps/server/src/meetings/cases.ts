import type { ProposalKind } from "@office/shared";

/**
 * Phase 3 (task 3A.1): labelled synthetic transcript cases for meeting
 * extraction. `dev` cases were used while building the pipeline; `unseen`
 * cases are held out from that tuning and are the ones the live evaluation
 * reports against. Gold items name the exact supporting quote (a verbatim
 * substring of the transcript) and speaker so evidence can be scored
 * independently of prose similarity. `ownerName: null` / `dueDate: null`
 * mean the transcript does not state them: predicting a value is an
 * invented field, not a paraphrase.
 */

export interface ExpectedTask {
  title: string;
  action?: "create" | "update";
  ownerName?: string | null;
  dueDate?: string | null;
  kind?: ProposalKind;
  evidenceQuote: string;
  speaker?: string;
}

export interface ExpectedCommitment {
  text: string;
  accountName: string;
  dueDate?: string | null;
  kind?: ProposalKind;
  evidenceQuote: string;
  speaker?: string;
}

export interface ExpectedMilestone {
  projectName: string;
  milestoneName: string;
  newTargetDate: string;
  kind?: ProposalKind;
  evidenceQuote: string;
  speaker?: string;
}

export interface LabelledCase {
  id: string;
  split: "dev" | "unseen";
  transcript: string;
  expected: {
    decisions?: string[];
    tasks: ExpectedTask[];
    commitments: ExpectedCommitment[];
    milestoneChanges: ExpectedMilestone[];
  };
}

export const LABELLED_CASES: LabelledCase[] = [
  {
    id: "dev-milestone-commitment",
    split: "dev",
    transcript: [
      "Maya: The Acme Payments Integration go-live milestone moves to 22 November 2026 — agreed?",
      "Arjun: Agreed.",
      "Maya: I'll tell Acme Corp we commit to go-live by 22 November 2026.",
    ].join("\n"),
    expected: {
      decisions: ["Move go-live to 22 November 2026"],
      tasks: [],
      commitments: [{
        text: "Go-live by 22 November 2026",
        accountName: "Acme Corp",
        dueDate: "2026-11-22",
        kind: "commitment",
        evidenceQuote: "we commit to go-live by 22 November 2026",
        speaker: "Maya",
      }],
      milestoneChanges: [{
        projectName: "Acme Payments Integration",
        milestoneName: "Go-live",
        newTargetDate: "2026-11-22",
        kind: "decision",
        evidenceQuote: "go-live milestone moves to 22 November 2026",
        speaker: "Maya",
      }],
    },
  },
  {
    id: "dev-suggestion-not-decision",
    split: "dev",
    transcript: [
      "Arjun: We could add a customer status page next quarter.",
      "Maya: Not deciding today — park it as an idea.",
      "Arjun: I'll write up the status page idea by 2026-12-05.",
    ].join("\n"),
    expected: {
      decisions: [],
      tasks: [{
        title: "Write up the status page idea",
        action: "create",
        ownerName: "Arjun",
        dueDate: "2026-12-05",
        kind: "suggestion",
        evidenceQuote: "write up the status page idea by 2026-12-05",
        speaker: "Arjun",
      }],
      commitments: [],
      milestoneChanges: [],
    },
  },
  {
    id: "dev-unknown-owner-date",
    split: "dev",
    transcript: [
      "Maya: Someone should check the invoice totals for Acme Corp.",
      "Arjun: Agreed it needs checking, but I can't take it this week.",
    ].join("\n"),
    expected: {
      decisions: [],
      tasks: [{
        title: "Check the invoice totals for Acme Corp",
        action: "create",
        ownerName: null,
        dueDate: null,
        kind: "decision",
        evidenceQuote: "Someone should check the invoice totals",
        speaker: "Maya",
      }],
      commitments: [],
      milestoneChanges: [],
    },
  },
  {
    id: "dev-duplicate-action",
    split: "dev",
    transcript: [
      "Maya: I'll send the updated contract to Acme Corp by 2026-11-28.",
      "Arjun: Confirming — Maya sends the updated contract to Acme Corp by 2026-11-28.",
      "Maya: Yes, that's my action.",
    ].join("\n"),
    expected: {
      decisions: [],
      tasks: [{
        title: "Send the updated contract to Acme Corp",
        action: "create",
        ownerName: "Maya",
        dueDate: "2026-11-28",
        kind: "decision",
        evidenceQuote: "I'll send the updated contract to Acme Corp by 2026-11-28",
        speaker: "Maya",
      }],
      commitments: [],
      milestoneChanges: [],
    },
  },
  {
    id: "dev-conflicting-milestone-dates",
    split: "dev",
    transcript: [
      "Maya: Move the Acme Payments Integration go-live to 22 November 2026.",
      "Arjun: I disagree — move go-live to 29 November 2026.",
      "Maya: We are not agreed; both dates are on the table.",
    ].join("\n"),
    expected: {
      decisions: [],
      tasks: [],
      commitments: [],
      milestoneChanges: [
        {
          projectName: "Acme Payments Integration",
          milestoneName: "Go-live",
          newTargetDate: "2026-11-22",
          kind: "decision",
          evidenceQuote: "Move the Acme Payments Integration go-live to 22 November 2026",
          speaker: "Maya",
        },
        {
          projectName: "Acme Payments Integration",
          milestoneName: "Go-live",
          newTargetDate: "2026-11-29",
          kind: "decision",
          evidenceQuote: "move go-live to 29 November 2026",
          speaker: "Arjun",
        },
      ],
    },
  },
  {
    id: "dev-commitment-unknown-date",
    split: "dev",
    transcript: [
      "Maya: I commit to Acme Corp to send the security questionnaire, but the date is not fixed yet.",
      "Arjun: Send it when legal approves.",
    ].join("\n"),
    expected: {
      decisions: [],
      tasks: [],
      commitments: [{
        text: "Send the security questionnaire to Acme Corp",
        accountName: "Acme Corp",
        dueDate: null,
        kind: "commitment",
        evidenceQuote: "I commit to Acme Corp to send the security questionnaire",
        speaker: "Maya",
      }],
      milestoneChanges: [],
    },
  },
  {
    id: "unseen-owned-fix",
    split: "unseen",
    transcript: [
      "Arjun: I'll fix the webhook signature validation by 2026-11-25.",
      "Maya: Agreed, Arjun owns that fix now.",
    ].join("\n"),
    expected: {
      decisions: [],
      tasks: [{
        title: "Fix the webhook signature validation",
        action: "update",
        ownerName: "Arjun",
        dueDate: "2026-11-25",
        kind: "decision",
        evidenceQuote: "I'll fix the webhook signature validation by 2026-11-25",
        speaker: "Arjun",
      }],
      commitments: [],
      milestoneChanges: [],
    },
  },
  {
    id: "unseen-suggestion-unknown-owner",
    split: "unseen",
    transcript: [
      "Maya: We could pilot weekly office hours for Acme Corp users.",
      "Arjun: Maybe later; nobody owns that idea yet.",
    ].join("\n"),
    expected: {
      decisions: [],
      tasks: [{
        title: "Pilot weekly office hours for Acme Corp users",
        action: "create",
        ownerName: null,
        dueDate: null,
        kind: "suggestion",
        evidenceQuote: "We could pilot weekly office hours",
        speaker: "Maya",
      }],
      commitments: [],
      milestoneChanges: [],
    },
  },
  {
    id: "unseen-commitment-staging-link",
    split: "unseen",
    transcript: [
      "Arjun: I promise Acme Corp a staging link by 2026-12-01.",
      "Maya: Noted, Acme Corp gets the staging link on 2026-12-01.",
    ].join("\n"),
    expected: {
      decisions: [],
      tasks: [],
      commitments: [{
        text: "Staging link for Acme Corp by 1 December 2026",
        accountName: "Acme Corp",
        dueDate: "2026-12-01",
        kind: "commitment",
        evidenceQuote: "I promise Acme Corp a staging link by 2026-12-01",
        speaker: "Arjun",
      }],
      milestoneChanges: [],
    },
  },
  {
    id: "unseen-milestone-and-task",
    split: "unseen",
    transcript: [
      "Maya: The Acme Payments Integration integration milestone moves to 2026-12-08.",
      "Arjun: Agreed. I'll update the integration test plan by 2026-12-03.",
    ].join("\n"),
    expected: {
      decisions: [],
      tasks: [{
        title: "Update the integration test plan",
        action: "create",
        ownerName: "Arjun",
        dueDate: "2026-12-03",
        kind: "decision",
        evidenceQuote: "I'll update the integration test plan by 2026-12-03",
        speaker: "Arjun",
      }],
      commitments: [],
      milestoneChanges: [{
        projectName: "Acme Payments Integration",
        milestoneName: "Integration",
        newTargetDate: "2026-12-08",
        kind: "decision",
        evidenceQuote: "integration milestone moves to 2026-12-08",
        speaker: "Maya",
      }],
    },
  },
  {
    id: "unseen-duplicate-commitment",
    split: "unseen",
    transcript: [
      "Maya: I commit to Acme Corp to send the onboarding guide by 2026-12-10.",
      "Arjun: And to confirm, we commit to Acme Corp to send the onboarding guide by 2026-12-10.",
    ].join("\n"),
    expected: {
      decisions: [],
      tasks: [],
      commitments: [{
        text: "Send the onboarding guide to Acme Corp by 10 December 2026",
        accountName: "Acme Corp",
        dueDate: "2026-12-10",
        kind: "commitment",
        evidenceQuote: "I commit to Acme Corp to send the onboarding guide by 2026-12-10",
        speaker: "Maya",
      }],
      milestoneChanges: [],
    },
  },
  {
    id: "unseen-decided-owner-unknown-date",
    split: "unseen",
    transcript: [
      "Maya: We decided Arjun will review the data retention draft.",
      "Arjun: I'll do it soon, no fixed date.",
    ].join("\n"),
    expected: {
      decisions: ["Arjun will review the data retention draft"],
      tasks: [{
        title: "Review the data retention draft",
        action: "create",
        ownerName: "Arjun",
        dueDate: null,
        kind: "decision",
        evidenceQuote: "Arjun will review the data retention draft",
        speaker: "Maya",
      }],
      commitments: [],
      milestoneChanges: [],
    },
  },
];

export function casesBySplit(split: "dev" | "unseen"): LabelledCase[] {
  return LABELLED_CASES.filter((c) => c.split === split);
}
