import type { StructuredFacts } from "./ground.js";

/**
 * Typed factual assertions (Phase 2 slice): the model selects assertions,
 * never prose. A discriminated union binds subject, predicate, value,
 * (negation) and evidence refs explicitly; the server verifies each one
 * against request-scoped structured facts before any text reaches the UI.
 *
 * No free prose, no "done"/"complete"/vibe claims: unknown kinds fail
 * parsing, unsupported values fail verification, and the deterministic
 * composer renders the accepted assertions.
 */

export type AssertionEvidence = {
  sourceType: "task" | "milestone" | "commitment" | "meeting" | "account" | "project" | "change";
  sourceId: string;
  revision: number;
};

export type DateAssertion = {
  kind: "date";
  subjectKind: "milestone";
  subjectId: string;
  value: string;
  negated?: boolean;
  evidence: AssertionEvidence[];
};
export type CountAssertion = {
  kind: "count";
  subjectKind: "project";
  subjectId: string;
  value: number;
  negated?: boolean;
  evidence: AssertionEvidence[];
};
export type OwnerAssertion = {
  kind: "owner";
  subjectKind: "task";
  subjectId: string;
  ownerId: string;
  negated?: boolean;
  evidence: AssertionEvidence[];
};
export type ApprovedChangeAssertion = {
  kind: "approvedChange";
  subjectKind: "milestone";
  subjectId: string;
  changeId: string;
  before: string;
  after: string;
  evidence: AssertionEvidence[];
};
export type StatementAssertion = {
  kind: "statement";
  subjectKind: "meeting";
  subjectId: string;
  projectId?: string | null;
  excerpt: string;
  evidence: AssertionEvidence[];
};

export type V2Assertion = DateAssertion | CountAssertion | OwnerAssertion | ApprovedChangeAssertion | StatementAssertion;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const SOURCE_TYPES = new Set(["task", "milestone", "commitment", "meeting", "account", "project", "change"]);

function obj(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function parseEvidence(value: unknown): AssertionEvidence[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 8) return null;
  const out: AssertionEvidence[] = [];
  for (const item of value) {
    const record = obj(item);
    if (!record) return null;
    if (
      typeof record.sourceType !== "string" || !SOURCE_TYPES.has(record.sourceType) ||
      typeof record.sourceId !== "string" || record.sourceId.length === 0 ||
      typeof record.revision !== "number" || !Number.isInteger(record.revision) || record.revision <= 0
    ) {
      return null;
    }
    out.push({ sourceType: record.sourceType as AssertionEvidence["sourceType"], sourceId: record.sourceId, revision: record.revision });
  }
  return out;
}

/** Parse raw model output into typed assertions; unknown shapes are rejected outright. */
export function parseAssertions(value: unknown): V2Assertion[] | null {
  const root = obj(value);
  if (!root || !Array.isArray(root.assertions)) return null;
  const out: V2Assertion[] = [];
  for (const item of root.assertions) {
    const record = obj(item);
    if (!record) return null;
    const evidence = parseEvidence(record.evidence);
    if (!evidence) return null;
    switch (record.kind) {
      case "date": {
        if (record.subjectKind !== "milestone" || typeof record.subjectId !== "string" || typeof record.value !== "string" || !ISO_DATE.test(record.value)) return null;
        out.push({ kind: "date", subjectKind: "milestone", subjectId: record.subjectId, value: record.value, negated: record.negated === true, evidence });
        break;
      }
      case "count": {
        if (record.subjectKind !== "project" || typeof record.subjectId !== "string" || typeof record.value !== "number" || !Number.isInteger(record.value) || record.value < 0) return null;
        out.push({ kind: "count", subjectKind: "project", subjectId: record.subjectId, value: record.value, negated: record.negated === true, evidence });
        break;
      }
      case "owner": {
        if (record.subjectKind !== "task" || typeof record.subjectId !== "string" || typeof record.ownerId !== "string" || record.ownerId.length === 0) return null;
        out.push({ kind: "owner", subjectKind: "task", subjectId: record.subjectId, ownerId: record.ownerId, negated: record.negated === true, evidence });
        break;
      }
      case "approvedChange": {
        if (
          record.subjectKind !== "milestone" ||
          typeof record.subjectId !== "string" || typeof record.changeId !== "string" || record.changeId.length === 0 ||
          typeof record.before !== "string" || !ISO_DATE.test(record.before) ||
          typeof record.after !== "string" || !ISO_DATE.test(record.after)
        ) return null;
        out.push({ kind: "approvedChange", subjectKind: "milestone", subjectId: record.subjectId, changeId: record.changeId, before: record.before, after: record.after, evidence });
        break;
      }
      case "statement": {
        if (
          record.subjectKind !== "meeting" || typeof record.subjectId !== "string" || record.subjectId.length === 0 ||
          typeof record.excerpt !== "string" || record.excerpt.trim().length === 0 || record.excerpt.length > 200
        ) return null;
        const projectId = typeof record.projectId === "string" ? record.projectId : null;
        out.push({ kind: "statement", subjectKind: "meeting", subjectId: record.subjectId, projectId, excerpt: record.excerpt, evidence });
        break;
      }
      default:
        return null;
    }
  }
  return out;
}

const evidenceSchema = {
  type: "array", minItems: 1, maxItems: 8,
  items: {
    type: "object", additionalProperties: false,
    properties: {
      sourceType: { type: "string", enum: [...SOURCE_TYPES] },
      sourceId: { type: "string", minLength: 1 },
      revision: { type: "integer", minimum: 1 },
    },
    required: ["sourceType", "sourceId", "revision"],
  },
};
const dateSchema = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
function assertionSchema(kind: string, subjectKind: string, fields: Record<string, unknown>, optional: string[] = []) {
  const properties = {
    kind: { type: "string", const: kind },
    subjectKind: { type: "string", const: subjectKind },
    subjectId: { type: "string", minLength: 1 },
    evidence: evidenceSchema,
    ...fields,
  };
  return {
    type: "object", additionalProperties: false, properties,
    required: Object.keys(properties).filter((key) => !optional.includes(key)),
  };
}

/** Structured-output schema announced to the model, matching the parser's variants. */
export const ASSERTIONS_JSON_SCHEMA = {
  type: "object",
  properties: {
    assertions: {
      type: "array",
      maxItems: 50,
      items: { anyOf: [
        assertionSchema("date", "milestone", { value: dateSchema, negated: { type: "boolean" } }, ["negated"]),
        assertionSchema("count", "project", { value: { type: "integer", minimum: 0 }, negated: { type: "boolean" } }, ["negated"]),
        assertionSchema("owner", "task", { ownerId: { type: "string", minLength: 1 }, negated: { type: "boolean" } }, ["negated"]),
        assertionSchema("approvedChange", "milestone", { changeId: { type: "string", minLength: 1 }, before: dateSchema, after: dateSchema }),
        assertionSchema("statement", "meeting", { excerpt: { type: "string", minLength: 1, maxLength: 200 }, projectId: { type: ["string", "null"] } }, ["projectId"]),
      ] },
    },
  },
  required: ["assertions"],
  additionalProperties: false,
} as const;

/** Verify one assertion against request-scoped typed facts (fail closed). */
export function verifyAssertion(a: V2Assertion, facts: StructuredFacts): boolean {
  switch (a.kind) {
    case "date": {
      const milestone = facts.milestones.get(a.subjectId);
      if (!milestone) return false;
      const equal = milestone.date.toLowerCase() === a.value.toLowerCase();
      return a.negated ? !equal : equal;
    }
    case "count": {
      const actual = facts.openCountByProject.get(a.subjectId);
      if (actual === undefined) return false;
      return a.negated ? actual !== a.value : actual === a.value;
    }
    case "owner": {
      const actual = facts.taskOwner.get(a.subjectId);
      if (actual === undefined) return false;
      return a.negated ? actual !== a.ownerId : actual === a.ownerId;
    }
    case "approvedChange": {
      const actual = facts.changeActual.get(a.changeId);
      if (!actual || actual.authority !== "approved") return false;
      return (
        actual.before.toLowerCase() === a.before.toLowerCase() &&
        actual.after.toLowerCase() === a.after.toLowerCase()
      );
    }
    case "statement": {
      if (!facts.linkedMeetings.has(a.subjectId)) return false;
      // The excerpt must be a verbatim slice of the actual text.
      const text = facts.statementText.get(a.subjectId);
      if (text === undefined || text.trim().length === 0) return false;
      if (!text.toLowerCase().includes(a.excerpt.trim().toLowerCase())) return false;
      // The evidence must cite the meeting itself.
      return a.evidence.some((e) => e.sourceType === "meeting" && e.sourceId === a.subjectId);
    }
    default:
      return false;
  }
}
