import type { AuthClaims } from "@office/shared";
import type { AuditRow } from "../db/repo.js";
import type { HistoryWindow, MemoryEvent } from "./events.js";

/**
 * Reliable history (V2-1B + Phase-1 completion): workspace-scoped,
 * timestamp-based reconstruction over linked actual-before events and
 * initial snapshots. Rows without `changeId` are unknown provenance
 * (a gap) — never guessed into coverage. Old-row patches replay on top
 * of the latest snapshot at or before `asOf`; anything before coverage
 * stays unknown.
 */
export interface Snapshot {
  id: string;
  workspaceId: string;
  table: string;
  rowId: string;
  revision: number;
  /** Full stored record snapshot at capture time. */
  values: Record<string, unknown>;
  ts: number;
}

export function coverageFor(
  audits: AuditRow[],
  reliableFrom: string,
  workspaceId?: string,
): HistoryWindow {
  const scoped = audits.filter((a) => workspaceId === undefined || a.workspaceId === workspaceId);
  const sorted = [...scoped].sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1));
  const gaps: string[] = [];
  for (const row of sorted) {
    if (row.changeId === null) {
      gaps.push(`audit ${row.id} has no change link`);
    }
  }
  const reliableTo = sorted.length
    ? new Date(sorted[sorted.length - 1]!.ts).toISOString().slice(0, 10)
    : reliableFrom;
  return { reliableFrom, reliableTo, gaps };
}

/**
 * As-of reconstruction at `ts` for one row: latest snapshot at or before
 * `ts` (or null if none satisfies coverage), then linked approve patches
 * replayed in recorded order. Unlinked or reject rows never patch.
 */
export function valueAsOf(
  audits: AuditRow[],
  rowId: string,
  ts: number,
  snapshots: Snapshot[] = [],
  claims?: AuthClaims,
): unknown {
  const scoped = audits.filter(
    (a) => a.rowId === rowId && a.action === "approve" && a.changeId != null &&
      (claims === undefined || a.workspaceId === claims.workspaceId),
  );
  const snaps = snapshots
    .filter(
      (s) =>
        s.rowId === rowId &&
        s.ts <= ts &&
        (claims === undefined || s.workspaceId === claims.workspaceId),
    )
    .sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1));
  if (snaps.length === 0) {
    const ordered = scoped.sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1));
    const upto = ordered.filter((a) => a.ts <= ts);
    if (upto.length === 0) return null;
    let current: Record<string, unknown> = {};
    for (const row of upto) {
      const patch = row.after as Record<string, unknown> | null;
      if (patch && typeof patch === "object") current = { ...current, ...patch };
    }
    return current;
  }
  const latest = snaps[snaps.length - 1]!;
  let current: Record<string, unknown> = { ...(latest.values ?? {}) };
  let seen = false;
  const patches = scoped
    .filter((a) => a.ts > latest.ts && a.ts <= ts && a.changeId !== null)
    .sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1));
  for (const row of patches) {
    const patch = row.after as Record<string, unknown> | null;
    if (patch && typeof patch === "object") {
      current = { ...current, ...patch };
    }
    seen = true;
  }
  void seen;
  return current;
}

export function toMemoryEvents(audits: AuditRow[]): MemoryEvent[] {
  return audits.map((a) => ({
    id: a.id,
    workspaceId: a.workspaceId,
    changeId: a.changeId,
    actorId: a.actorId,
    action: a.action,
    table: a.table,
    rowId: a.rowId,
    before: a.before,
    after: a.after,
    revision: a.revision ?? 1,
    ts: a.ts,
  }));
}
