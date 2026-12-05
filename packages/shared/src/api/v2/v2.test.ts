import { describe, expect, it } from "vitest";
import {
  AskPlan,
  AskV2Request,
  AskV2Response,
  EvidenceRef,
  RetrievalOperation,
  StaleConflictBody,
  V2_MAX_TOOL_CALLS,
} from "./index.js";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const evidence = {
  sourceType: "milestone",
  sourceId: id(4),
  revision: 3,
  authority: "current",
  label: "Go-live",
} as const;

describe("V2 contracts (Phase 1, task 1A.2)", () => {
  it("accepts a valid V2 request with follow-up context", () => {
    expect(
      AskV2Request.parse({
        question: "What changed since last week?",
        asOf: "2026-11-27",
        timezone: "Europe/London",
        priorTurns: ["What is the status of Acme?"],
        requestId: id(9),
      }),
    ).toBeTruthy();
  });

  it("rejects client-supplied workspace and unknown fields", () => {
    expect(AskV2Request.safeParse({ question: "q", workspaceId: "x" }).success).toBe(false);
    expect(AskV2Request.safeParse({ question: "q", smuggled: 1 }).success).toBe(false);
    expect(AskV2Request.safeParse({ question: "" }).success).toBe(false);
    expect(AskV2Request.safeParse({ question: "q", asOf: "27-11-2026" }).success).toBe(false);
    expect(AskV2Request.safeParse({ question: "q", priorTurns: ["a", "b", "c", "d"] }).success).toBe(false);
  });

  it("accepts each response-union member and enforces refinements", () => {
    expect(
      AskV2Response.parse({ kind: "answer", answer: "a", claims: [{ text: "t", evidence: [evidence] }] }),
    ).toBeTruthy();
    expect(
      AskV2Response.parse({
        kind: "partial", answer: "a", claims: [{ text: "t", evidence: [evidence] }],
        missing: ["Approver for the second change"],
      }),
    ).toBeTruthy();
    expect(
      AskV2Response.parse({ kind: "clarification", question: "Which Acme?", candidates: [{ id: "a", name: "Acme Corp", kind: "account" }] }),
    ).toBeTruthy();
    expect(AskV2Response.parse({ kind: "abstained", answer: "No record." })).toBeTruthy();
    expect(AskV2Response.safeParse({ kind: "answer", answer: "a", claims: [] }).success).toBe(false);
    expect(AskV2Response.safeParse({ kind: "partial", answer: "a", claims: [{ text: "t", evidence: [evidence] }] }).success).toBe(false);
    expect(AskV2Response.safeParse({ kind: "clarification", question: "q", candidates: [] }).success).toBe(false);
  });

  it("binds evidence to a revision and authority", () => {
    expect(EvidenceRef.parse(evidence)).toBeTruthy();
    expect(EvidenceRef.safeParse({ ...evidence, revision: 0 }).success).toBe(false);
    expect(EvidenceRef.safeParse({ ...evidence, authority: "draft" }).success).toBe(false);
    expect(EvidenceRef.safeParse({ ...evidence, sourceId: "nope" }).success).toBe(false);
    expect(EvidenceRef.safeParse({ ...evidence, smuggled: 1 }).success).toBe(false);
  });

  it("allowlist-enforces planner operations and bounds", () => {
    expect(RetrievalOperation.parse("structured_history")).toBe("structured_history");
    expect(RetrievalOperation.safeParse("run_sql").success).toBe(false);
    expect(
      AskPlan.parse({
        intents: ["project_status"],
        operations: ["structured_current"],
        entities: [{ kind: "project", id: id(3) }],
        limit: 5,
      }),
    ).toBeTruthy();
    expect(AskPlan.safeParse({ intents: [], operations: ["structured_current"], entities: [], limit: 5 }).success).toBe(false);
    expect(AskPlan.safeParse({ intents: ["project_status"], operations: [], entities: [], limit: 5 }).success).toBe(false);
    expect(AskPlan.safeParse({ intents: ["project_status"], operations: ["vector_semantic"], entities: [], limit: 51 }).success).toBe(false);
    expect(AskPlan.safeParse({ intents: ["not_an_intent"], operations: ["structured_current"], entities: [], limit: 5 }).success).toBe(false);
    expect(V2_MAX_TOOL_CALLS).toBe(8);
  });

  it("validates stale-conflict bodies", () => {
    expect(
      StaleConflictBody.parse({ error: "stale_conflict", message: "target moved", currentRevision: 4, expectedRevision: 3 }),
    ).toBeTruthy();
    expect(StaleConflictBody.safeParse({ error: "conflict", message: "x" }).success).toBe(false);
  });
});
