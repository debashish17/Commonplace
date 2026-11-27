import { z } from "zod";

/**
 * Independent UUID schema instance (same validation as `api/index.js`
 * `RecordId`, but no import of `api/index.js` — that would cycle through
 * the `api/v2` re-export and break downstream bundling).
 */
export const RecordId = z.string().uuid();
export type RecordId = z.infer<typeof RecordId>;

/**
 * V2 evidence (Phase 1, task 1A.1): an authorised pointer to source
 * content. `revision` is a per-record monotonic integer; the server
 * validates it against stored state on every use. The workspace is
 * never in the payload — it is derived from authenticated claims.
 */
export const Revision = z.number().int().positive();
export type Revision = z.infer<typeof Revision>;

/** Authority of the cited evidence (see V2-1A decisions; R1/R4 carry forward). */
export const Authority = z.enum(["current", "approved", "pending", "rejected", "statement"]);
export type Authority = z.infer<typeof Authority>;

export const EvidenceSourceType = z.enum([
  "task",
  "milestone",
  "commitment",
  "meeting",
  "account",
  "project",
  "change",
]);
export type EvidenceSourceType = z.infer<typeof EvidenceSourceType>;

export const EvidenceRef = z
  .object({
    sourceType: EvidenceSourceType,
    sourceId: RecordId,
    revision: Revision,
    authority: Authority,
    label: z.string().trim().min(1),
    meetingLabel: z.string().trim().min(1).optional(),
    approverName: z.string().trim().min(1).optional(),
    /** Transcript excerpt location (validated offsets, only where supplied). */
    excerpt: z.string().trim().min(1).optional(),
    startOffset: z.number().int().nonnegative().optional(),
    endOffset: z.number().int().nonnegative().optional(),
  })
  .strict();
export type EvidenceRef = z.infer<typeof EvidenceRef>;

/** One factual claim with its required evidence (claim-level grounding). */
export const EvidenceClaim = z
  .object({
    text: z.string().trim().min(1),
    evidence: z.array(EvidenceRef).min(1),
  })
  .strict();
export type EvidenceClaim = z.infer<typeof EvidenceClaim>;

/** Reliability window for historical statements. */
export const HistoryCoverage = z
  .object({
    /** First reliable instant (ISO date, inclusive). */
    reliableFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    reliableTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    gaps: z.array(z.string().trim().min(1)),
  })
  .strict()
  .refine((c) => c.reliableFrom <= c.reliableTo, { message: "coverage start after end" });
export type HistoryCoverage = z.infer<typeof HistoryCoverage>;
