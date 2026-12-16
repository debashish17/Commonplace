import { z } from "zod";
import { EvidenceClaim, HistoryCoverage, RecordId } from "./evidence.js";

/** Same bound as legacy `AskRequest` (declared locally to avoid an import cycle). */
export const ASK_V2_QUESTION_MAX = 1000;

/**
 * V2 ask (Phase 1, task 1A.1). `POST /ask/v2` is opt-in and off by
 * default; legacy `POST /ask` is unchanged. No workspace field: claims
 * supply it server-side. Follow-ups reference resolved IDs only
 * (`priorTurns` echoes the user's own prior questions, never model output).
 */
export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export type IsoDate = z.infer<typeof IsoDate>;

export const AskV2Request = z
  .object({
    question: z.string().trim().min(1).max(ASK_V2_QUESTION_MAX),
    asOf: IsoDate.optional(),
    timezone: z.string().trim().min(1).optional(),
    priorTurns: z.array(z.string().trim().min(1).max(ASK_V2_QUESTION_MAX)).max(3).optional(),
    requestId: RecordId.optional(),
  })
  .strict();
export type AskV2Request = z.infer<typeof AskV2Request>;

export const ClarificationCandidate = z
  .object({
    id: z.string().min(1),
    name: z.string().trim().min(1),
    kind: z.enum(["project", "account", "person"]),
  })
  .strict();
export type ClarificationCandidate = z.infer<typeof ClarificationCandidate>;

const Interval = z
  .object({ start: IsoDate, end: IsoDate })
  .strict()
  .refine((v) => v.start <= v.end, { message: "interval start after end" });

const AskV2Base = {
  coverage: HistoryCoverage.optional(),
  interval: Interval.optional(),
};

export const AskV2Response = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("answer"), answer: z.string().trim().min(1), claims: z.array(EvidenceClaim).min(1), ...AskV2Base })
    .strict(),
  z
    .object({
      kind: z.literal("partial"),
      answer: z.string().trim().min(1),
      claims: z.array(EvidenceClaim).min(1),
      missing: z.array(z.string().trim().min(1)).min(1),
      ...AskV2Base,
    })
    .strict(),
  z
    .object({
      kind: z.literal("clarification"),
      question: z.string().trim().min(1),
      candidates: z.array(ClarificationCandidate).min(1).max(10),
      ...AskV2Base,
    })
    .strict(),
  z
    .object({ kind: z.literal("abstained"), answer: z.string().trim().min(1), ...AskV2Base })
    .strict(),
]);
export type AskV2Response = z.infer<typeof AskV2Response>;

/** Body of a V2 stale-proposal conflict (HTTP 409; 1A.1 D11). */
export const StaleConflictBody = z
  .object({
    error: z.literal("stale_conflict"),
    message: z.string().trim().min(1),
    currentRevision: z.number().int().positive(),
    expectedRevision: z.number().int().positive(),
  })
  .strict();
export type StaleConflictBody = z.infer<typeof StaleConflictBody>;
