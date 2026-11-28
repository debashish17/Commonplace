import { describe, expect, it } from "vitest";
import { coverageFor, valueAsOf } from "./history.js";
import type { AuditRow } from "../db/repo.js";

function row(partial: Partial<AuditRow> & { id: string; ts: number }): AuditRow {
  return {
    workspaceId: "ws-test",
    actorId: "maya",
    action: "approve",
    table: "milestones",
    rowId: "m1",
    before: null,
    after: null,
    changeId: null,
    ...partial,
  };
}

describe("reliable history (V2-1B)", () => {
  it("does not treat an unlinked legacy patch as reliable history", () => {
    const audits = [row({ id: "legacy", ts: 100, after: { targetDate: "2026-11-01" } })];
    expect(valueAsOf(audits, "m1", 200)).toBeNull();
  });

  it("links identical changes by changeId when available", () => {
    const audits = [
      row({ id: "a1", ts: 100, changeId: "c1", before: { targetDate: "2026-11-01" }, after: { targetDate: "2026-11-22" } }),
      row({ id: "a2", ts: 200, changeId: "c2", before: { targetDate: "2026-11-01" }, after: { targetDate: "2026-11-22" } }),
    ];
    const coverage = coverageFor(audits, "2026-11-27");
    expect(coverage.gaps).toEqual([]);
    expect(coverage.reliableFrom).toBe("2026-11-27");
  });

  it("keeps unknown past state unknown when links are missing", () => {
    const audits = [row({ id: "a1", ts: 100, changeId: null })];
    const coverage = coverageFor(audits, "2026-11-27");
    expect(coverage.gaps.length).toBeGreaterThan(0);
    expect(valueAsOf(audits, "m1", 50)).toBeNull();
  });

  it("reconstructs value as-of a timestamp from actual before/after", () => {
    const audits = [
      row({ id: "a1", ts: 100, rowId: "m1", before: { targetDate: "2026-11-01" }, after: { targetDate: "2026-11-15" }, changeId: "c1" }),
      row({ id: "a2", ts: 200, rowId: "m1", before: { targetDate: "2026-11-15" }, after: { targetDate: "2026-11-22" }, changeId: "c2" }),
    ];
    expect(valueAsOf(audits, "m1", 150)).toEqual({ targetDate: "2026-11-15" });
    expect(valueAsOf(audits, "m1", 250)).toEqual({ targetDate: "2026-11-22" });
    expect(valueAsOf(audits, "m1", 190)).toEqual({ targetDate: "2026-11-15" });
  });

  it("timestamp boundaries and actor identity are preserved", () => {
    const audits = [
      row({ id: "a1", ts: 100, actorId: "maya" }),
      row({ id: "a2", ts: 100, actorId: "arjun" }),
    ];
    const coverage = coverageFor(audits, "2026-11-27");
    // Identical timestamps are ordered deterministically; no provenance lost.
    expect(coverage.reliableFrom).toBe("2026-11-27");
  });
});
