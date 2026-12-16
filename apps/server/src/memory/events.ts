/** V2 memory events (Phase 1, task 1B.1): linked change/audit provenance. */
export interface MemoryEvent {
  /** Stable event id (audit row id). */
  id: string;
  workspaceId: string;
  changeId: string | null;
  actorId: string;
  action: "approve" | "reject";
  table: string;
  rowId: string;
  /** Actual stored values (never a copy of the proposal). */
  before: unknown;
  after: unknown;
  /** Revision of the target row after the event (1-based). */
  revision: number;
  ts: number;
}

export interface HistoryWindow {
  reliableFrom: string;
  reliableTo: string;
  gaps: string[];
}
