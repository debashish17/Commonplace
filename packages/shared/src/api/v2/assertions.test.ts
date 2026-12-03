import { describe, expect, it } from "vitest";
import { V2Assertions, ASSERTIONS_JSON_SCHEMA } from "./assertions.js";

describe("V2Assertions strict contract", () => {
  it("rejects unknown assertion kind", () => {
    expect(V2Assertions.safeParse({ assertions: [{ kind: "unknown", subjectKind: "milestone", subjectId: "x", value: "2026-11-22", evidence: [{ sourceType: "milestone", sourceId: "x", revision: 1 }] }] }).success).toBe(false);
  });
  it("enforces max 50 assertions", () => {
    const good = { kind: "count", subjectKind: "project", subjectId: "p", value: 1, evidence: [{ sourceType: "project", sourceId: "p", revision: 1 }] };
    expect(V2Assertions.safeParse({ assertions: Array.from({ length: 50 }, () => good) }).success).toBe(true);
    expect(V2Assertions.safeParse({ assertions: Array.from({ length: 51 }, () => good) }).success).toBe(false);
  });
  it("provider schema derives from runtime validation", () => {
    // The derived JSON schema must describe the same variant kinds
    const schema = ASSERTIONS_JSON_SCHEMA as unknown as { properties: { assertions: { items: { oneOf: unknown[] } } } };
    const variants = (schema.properties.assertions.items as unknown as { oneOf: Array<{ properties: { kind: unknown } }> }).oneOf;
    const kinds = variants.map((v) => (v.properties.kind as { const: string }).const).sort();
    expect(kinds).toEqual(["approvedChange", "count", "date", "owner", "statement"].sort());
  });
});
