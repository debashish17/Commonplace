import { randomUUID } from "node:crypto";
import type { CallEndConfirm } from "@office/shared";

/**
 * End-of-meeting participant confirmations (V2-3B.3 completion, owner
 * approved 16 December): one attempt per live session. The server
 * snapshots the admitted connections for the session at attempt
 * start, sends each a scoped `CallEndRequest`, and collects
 * `CallEndConfirm` replies. Only a reply from a snapshotted
 * connection matching zone + session + attempt counts; `ready`
 * requires nothing pending. Silence, departure, a stale attempt or a
 * spoofed reply can never substitute for a positive confirmation —
 * at the bound, anything not positively ready resolves as
 * missing/unresolved and the caller refuses the save explicitly.
 *
 * Concurrent end posts join the in-flight attempt (same attemptId,
 * same outcome promise) instead of starting rival attempts; the
 * session key itself never changes across retries. Attempts are
 * process-local: a restart loses the attempt, never the durable
 * session — a retry simply starts a fresh attempt.
 */

export interface CallEndAttemptOutcome {
  /** Snapshot connections that confirmed ready. */
  ready: number;
  /** Snapshot connections that confirmed unresolved. */
  unresolved: number;
  /** Snapshot connections that never (validly) replied. */
  missing: number;
  /** Sum of pendingCounts reported by unresolved replies (counts only). */
  unresolvedPending: number;
  /** True when at least one valid reply arrived (modern clients present). */
  responded: boolean;
}

export interface CallEndAttemptHandle {
  attemptId: string;
  outcome: Promise<CallEndAttemptOutcome>;
  /** Connections asked to confirm (capable snapshot size; 0 on a bare registry handle). */
  snapshotSize: number;
  /** Legacy (non-capable) admitted connections also present in the zone. */
  hasLegacy: boolean;
}

interface Attempt {
  attemptId: string;
  zoneId: string;
  sessionId: string;
  snapshot: Map<string, string>;
  responses: Map<string, { status: "ready" | "unresolved"; pendingCount: number }>;
  resolve: (outcome: CallEndAttemptOutcome) => void;
  outcome: Promise<CallEndAttemptOutcome>;
  settled: boolean;
}

export class CallEndAttemptRegistry {
  private readonly attempts = new Map<string, Attempt>();

  /**
   * Begin (or join) the end attempt for a session. `snapshot` maps
   * connectionId → userId for the connections admitted RIGHT NOW; an
   * empty snapshot starts no attempt (legacy/no-room fallback). The
   * request is sent once, at creation, to each snapshot connection.
   */
  begin(input: {
    zoneId: string;
    sessionId: string;
    snapshot: ReadonlyMap<string, string>;
    waitMs: number;
    sendRequest: (connectionId: string, message: { zoneId: string; sessionId: string; attemptId: string }) => void;
  }): CallEndAttemptHandle | null {
    const existing = this.attempts.get(input.sessionId);
    if (existing && !existing.settled) {
      return {
        attemptId: existing.attemptId,
        outcome: existing.outcome,
        snapshotSize: existing.snapshot.size,
        hasLegacy: false,
      };
    }
    if (input.snapshot.size === 0) return null;
    let resolve!: (outcome: CallEndAttemptOutcome) => void;
    const outcome = new Promise<CallEndAttemptOutcome>((r) => {
      resolve = r;
    });
    const attempt: Attempt = {
      attemptId: randomUUID(),
      zoneId: input.zoneId,
      sessionId: input.sessionId,
      snapshot: new Map(input.snapshot),
      responses: new Map(),
      resolve,
      outcome,
      settled: false,
    };
    this.attempts.set(input.sessionId, attempt);
    for (const connectionId of attempt.snapshot.keys()) {
      try {
        input.sendRequest(connectionId, {
          zoneId: attempt.zoneId,
          sessionId: attempt.sessionId,
          attemptId: attempt.attemptId,
        });
      } catch {
        // A dead connection simply never replies (missing at the bound).
      }
    }
    const timer = setTimeout(() => this.settle(attempt), Math.max(0, input.waitMs));
    // A pending attempt must not keep a test/process alive on its own;
    // the HTTP/socket handlers awaiting it keep the loop busy meanwhile.
    (timer as unknown as { unref?: () => void }).unref?.();
    return {
      attemptId: attempt.attemptId,
      outcome,
      snapshotSize: attempt.snapshot.size,
      hasLegacy: false,
    };
  }

  /**
   * Record one confirmation. Returns true only for a reply from a
   * snapshotted connection matching zone + session + attempt.
   * Unresolved is sticky: once a connection reports unresolved (or a
   * positive pendingCount), a later `ready` from it cannot upgrade
   * the attempt — a failed/stale reply never counts as ready.
   */
  confirm(connectionId: string, message: CallEndConfirm): boolean {
    const attempt = this.attempts.get(message.sessionId);
    if (!attempt || attempt.settled) return false;
    if (attempt.attemptId !== message.attemptId || attempt.zoneId !== message.zoneId) return false;
    if (!attempt.snapshot.has(connectionId)) return false;
    const previous = attempt.responses.get(connectionId);
    const pendingCount = Math.max(0, message.pendingCount);
    const unresolved = previous?.status === "unresolved" || message.status === "unresolved" || pendingCount > 0;
    attempt.responses.set(connectionId, {
      status: unresolved ? "unresolved" : "ready",
      pendingCount: unresolved ? Math.max(pendingCount, previous?.pendingCount ?? 0) : 0,
    });
    if (attempt.responses.size >= attempt.snapshot.size) this.settle(attempt);
    return true;
  }

  /** Settle every pending attempt (room dispose): waiters resolve with current counts. */
  clear(): void {
    for (const attempt of [...this.attempts.values()]) this.settle(attempt);
  }

  private settle(attempt: Attempt): void {
    if (attempt.settled) return;
    attempt.settled = true;
    if (this.attempts.get(attempt.sessionId) === attempt) {
      this.attempts.delete(attempt.sessionId);
    }
    let ready = 0;
    let unresolved = 0;
    let unresolvedPending = 0;
    for (const response of attempt.responses.values()) {
      if (response.status === "ready") {
        ready += 1;
      } else {
        unresolved += 1;
        unresolvedPending += response.pendingCount;
      }
    }
    attempt.resolve({
      ready,
      unresolved,
      missing: attempt.snapshot.size - attempt.responses.size,
      unresolvedPending,
      responded: attempt.responses.size > 0,
    });
  }
}
