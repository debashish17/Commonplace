import { V2_MAX_EVIDENCE, V2_MAX_TOOL_CALLS, type AskPlan, type RetrievalOperation } from "@office/shared";
import type { V2Intent } from "./resolve.js";

/**
 * Executed model plans (Phase 2): a validated `AskPlan` maps to real
 * retrieval work. The model never supplies entity ids, workspace or
 * SQL — resolution stays deterministic/claims-scoped. Plan-derived
 * intents/operations are unioned with the deterministic ones (never
 * removing deterministic coverage); the plan interval is adopted only
 * when the deterministic interval is null. Limits are bounded here.
 */

const INTENT_SYNONYMS: Record<string, V2Intent> = {
  status: "project_status",
  current_status: "project_status",
  project_status: "project_status",
  account_status: "account_status",
  owner_lookup: "owner_lookup",
  who_owns: "owner_lookup",
  owners: "owner_lookup",
  history_change: "history_change",
  change_history: "history_change",
  decision_history: "history_change",
  why_delayed: "why_delayed",
  delayed: "why_delayed",
  blocked: "why_delayed",
  approve_provenance: "approve_provenance",
  who_approved: "approve_provenance",
  pending_vs_approved: "pending_vs_approved",
  approved: "pending_vs_approved",
  rejected_proposal: "rejected_proposal",
  rejected: "rejected_proposal",
  comparison: "comparison",
  compare: "comparison",
  count: "count",
  other: "other",
};

export interface ResolvedPlan {
  intents: V2Intent[];
  operations: RetrievalOperation[];
  interval: { start: string; end: string } | null;
  limit: number;
  /** Model-supplied entities (advisory only; never trusted). */
  entityHints: number;
  /** Bounded alternate FTS phrases (max 3, each 1..160 chars). */
  searchQueries: string[];
}

/** Validate + bound a parsed AskPlan (schema already checked by caller). */
export function resolvePlan(plan: AskPlan): ResolvedPlan {
  const intents: V2Intent[] = [];
  for (const raw of plan.intents) {
    const mapped = INTENT_SYNONYMS[raw.trim().toLowerCase()];
    if (mapped && !intents.includes(mapped)) intents.push(mapped);
  }
  const allowed: RetrievalOperation[] = ["structured_current", "structured_history", "fts_transcript"];
  const operations = plan.operations.filter(
    (op): op is RetrievalOperation => allowed.includes(op),
  ).slice(0, V2_MAX_TOOL_CALLS);
  const interval = plan.interval && plan.interval.start <= plan.interval.end
    ? { start: plan.interval.start, end: plan.interval.end }
    : null;
  const limit = Math.max(1, Math.min(V2_MAX_EVIDENCE, plan.limit));
  const rawQueries = plan.searchQueries ?? [];
  const searchQueries = rawQueries
    .map((q) => q.trim().replace(/\s+/g, " ").slice(0, 160))
    .filter((q) => q.length >= 1 && q.length <= 160)
    .slice(0, 3);
  return { intents, operations, interval, limit, entityHints: plan.entities.length, searchQueries };
}
