import { z } from "zod";
import { IsoDate } from "./ask.js";

/**
 * Strict Zod union for typed factual assertions the model may produce.
 * The model selects facts, never prose; every assertion binds subject,
 * predicate, value, (negation) and evidence. Unknown kinds, missing
 * required fields, or bad shapes are rejected by strict parsing.
 *
 * Server-side runtime validation uses THIS schema (server has no direct
 * zod dependency; `@office/shared` does), and the same schema text is
 * announced to the provider (`ASSERTIONS_JSON_SCHEMA`), so provider
 * output and runtime parsing cannot drift.
 */

const Evidence = z
  .object({
    sourceType: z.enum(["task", "milestone", "commitment", "meeting", "account", "project", "change"]),
    sourceId: z.string().min(1),
    revision: z.number().int().positive(),
  })
  .strict();

const EvidenceList = z.array(Evidence).min(1).max(8);

export const V2Assertions = z
  .object({ assertions: z.array(z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("date"),
      subjectKind: z.literal("milestone"),
      subjectId: z.string().min(1),
      value: IsoDate,
      negated: z.boolean().optional(),
      evidence: EvidenceList,
    }).strict(),
    z.object({
      kind: z.literal("count"),
      subjectKind: z.literal("project"),
      subjectId: z.string().min(1),
      value: z.number().int().nonnegative(),
      negated: z.boolean().optional(),
      evidence: EvidenceList,
    }).strict(),
    z.object({
      kind: z.literal("owner"),
      subjectKind: z.literal("task"),
      subjectId: z.string().min(1),
      ownerId: z.string().min(1),
      negated: z.boolean().optional(),
      evidence: EvidenceList,
    }).strict(),
    z.object({
      kind: z.literal("approvedChange"),
      subjectKind: z.literal("milestone"),
      subjectId: z.string().min(1),
      changeId: z.string().min(1),
      before: IsoDate,
      after: IsoDate,
      evidence: EvidenceList,
    }).strict(),
    z.object({
      kind: z.literal("statement"),
      subjectKind: z.literal("meeting"),
      subjectId: z.string().min(1),
      projectId: z.string().nullable().optional(),
      excerpt: z.string().min(1).max(200),
      evidence: EvidenceList,
    }).strict(),
  ])) })
  .strict();

export type V2Assertion = z.infer<typeof V2Assertions>["assertions"][number];

/** Plain-JSON view for the provider structured-output schema hint. */
export const ASSERTIONS_JSON_SCHEMA = {
  type: "object",
  properties: {
    assertions: {
      type: "array",
      maxItems: 50,
      items: { anyOf: [
        { type: "object", properties: { kind: { type: "string", const: "date" }, subjectKind: { type: "string", const: "milestone" }, subjectId: { type: "string" }, value: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, negated: { type: "boolean" }, evidence: { type: "array" } }, required: ["kind", "subjectKind", "subjectId", "value", "evidence"] },
        { type: "object", properties: { kind: { type: "string", const: "count" }, subjectKind: { type: "string", const: "project" }, subjectId: { type: "string" }, value: { type: "integer", minimum: 0 }, negated: { type: "boolean" }, evidence: { type: "array" } }, required: ["kind", "subjectKind", "subjectId", "value", "evidence"] },
        { type: "object", properties: { kind: { type: "string", const: "owner" }, subjectKind: { type: "string", const: "task" }, subjectId: { type: "string" }, ownerId: { type: "string" }, negated: { type: "boolean" }, evidence: { type: "array" } }, required: ["kind", "subjectKind", "subjectId", "ownerId", "evidence"] },
        { type: "object", properties: { kind: { type: "string", const: "approvedChange" }, subjectKind: { type: "string", const: "milestone" }, subjectId: { type: "string" }, changeId: { type: "string" }, before: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, after: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, evidence: { type: "array" } }, required: ["kind", "subjectKind", "subjectId", "changeId", "before", "after", "evidence"] },
        { type: "object", properties: { kind: { type: "string", const: "statement" }, subjectKind: { type: "string", const: "meeting" }, subjectId: { type: "string" }, projectId: { type: ["string", "null"] }, excerpt: { type: "string", minLength: 1, maxLength: 200 }, evidence: { type: "array" } }, required: ["kind", "subjectKind", "subjectId", "excerpt", "evidence"] },
      ] },
    },
  },
  required: ["assertions"],
  additionalProperties: false,
} as const;
