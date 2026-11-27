import type { AuditRow } from "../db/repo.js";
import type { HistoryWindow, MemoryEvent } from "./events.js";

/**
 * History coverage (V2-1B, task 1B.3): reliable from the first linked
 * event; rows without `changeId` are unknown provenance (a gap).
 */
export function coverageFor(audits: AuditRow[], reliableFrom: string): HistoryWindow {
  const sorted = [...audits].sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1));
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
 * As-of reconstruction: the target row's value at `ts`, replaying actual
 * before/after in order. Unknown (null) before the first linked event.
 */
export function valueAsOf(audits: AuditRow[], rowId: string, ts: number): unknown {
  const ordered = audits
    .filter((a) => a.rowId === rowId && a.action === "approve")
    .sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1));
  let current: unknown = null;
  let seen = false;
  for (const row of ordered) {
    if (row.ts > ts) break;
    current = row.after;
    seen = true;
  }
  return seen ? current : null;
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
    revision: 1,
    ts: a.ts,
  }));
}
