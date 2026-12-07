import { z } from "zod";
import { IsoDate } from "./ask.js";

/**
 * V2 scoped retrieval (Phase 1, task 1A.1 D5/D6). The planner allowlists
 * read-only operations; the model never supplies SQL, workspace, or
 * writes. Limits are enforced server-side per request.
 */
export const RetrievalOperation = z.enum([
  "structured_current",
  "structured_history",
  "fts_transcript",
  "vector_semantic",
]);
export type RetrievalOperation = z.infer<typeof RetrievalOperation>;

export const V2_MAX_TOOL_CALLS = 8;
export const V2_REQUEST_TIMEOUT_MS = 30_000;
export const V2_MAX_EVIDENCE = 50;
export const V2_MAX_CONTEXT_TOKENS = 8000;
export const V2_FOLLOW_UP_TTL_MS = 15 * 60_000;

export const ResolvedEntity = z
  .object({
    kind: z.enum(["project", "account", "person", "task"]),
    id: z.string().min(1),
  })
  .strict();
export type ResolvedEntity = z.infer<typeof ResolvedEntity>;

export const DateInterval = z
  .object({ start: IsoDate, end: IsoDate })
  .strict()
  .refine((v) => v.start <= v.end, { message: "interval start after end" });
export type DateInterval = z.infer<typeof DateInterval>;

/** Explicit intent vocabulary shared by planner prompt, schema and execution. */
export const V2Intent = z.enum([
  "project_status",
  "account_status",
  "owner_lookup",
  "history_change",
  "why_delayed",
  "approve_provenance",
  "pending_vs_approved",
  "rejected_proposal",
  "comparison",
  "count",
  "other",
]);
export type V2Intent = z.infer<typeof V2Intent>;

/** Planner output (LLM): strict-allowlisted, bounded, validated with Zod. */
export const AskPlan = z
  .object({
    intents: z.array(V2Intent).min(1).max(5),
    operations: z.array(RetrievalOperation).min(1).max(V2_MAX_TOOL_CALLS),
    entities: z.array(ResolvedEntity).max(V2_MAX_EVIDENCE),
    interval: DateInterval.optional(),
    asOf: IsoDate.optional(),
    limit: z.number().int().min(1).max(V2_MAX_EVIDENCE),
    searchQueries: z.array(z.string().trim().min(1).max(160)).max(3).optional(),
  })
  .strict();
export type AskPlan = z.infer<typeof AskPlan>;
