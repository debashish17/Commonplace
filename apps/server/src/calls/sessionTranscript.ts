/**
 * Ordered, bounded transcript for ONE logical call session (V2-3B.2):
 * scoped to workspace + zone + the server-issued session id, held by the
 * one office process, in arrival order. This replaces the callable-zone
 * buffer for live meetings: the old per-zone `TranscriptBuffer` dropped
 * its oldest lines silently past 500 segments, so a long meeting saved a
 * truncated transcript presented as complete.
 *
 * Guarantees are scoped to what this server can know from the current
 * caption payload (shared `CaptionSend`: text/final/client-ts only — no
 * session id, track or stable segment id; that contract change is a
 * reported request, not implemented here):
 *
 * - Identity: each stored final carries the authenticated server user id
 *   and display name read from the room player at receipt, so attribution
 *   survives socket/session changes and a speaker's rejoin under a new
 *   connection. Nothing is inferred from client text, names in the text
 *   or equal (text, ts) pairs.
 * - Order/time: `serverSeq` is a per-session monotonic sequence assigned
 *   in server receipt order; `serverTs` is the receipt wall clock. The
 *   client timestamp is retained as supplied but never orders segments.
 * - Repetition: genuine repeated utterances are stored as separate
 *   segments. There is no deduplication of any kind.
 * - Bounds: at most `maxSegments` segments and `maxChars` assembled
 *   characters are kept. A final that would exceed either bound is NOT
 *   stored and the session is marked `incomplete` permanently — once
 *   incomplete, every further final is likewise refused and counted,
 *   even a short one that would fit, so the kept text stays a true
 *   prefix. Kept lines stay intact and are never evicted to make room,
 *   and the caller must not submit the kept text as a complete meeting
 *   (`POST /meetings` rejects an incomplete live session recoverably).
 *   The char bound
 *   matches the express JSON body ceiling, so text kept for the explicit
 *   recovery/paste route fits the existing HTTP path.
 * - Immutability/release: `freeze` (session rotation) makes the kept
 *   segments immutable; `release` (successful save, expiry or eviction)
 *   drops them. Nothing here is durable: a server restart forgets every
 *   session transcript (already-saved meetings still replay by key).
 */

export interface SessionScope {
  workspaceId: string;
  zoneId: string;
  sessionId: string;
}

export interface SessionFinalInput {
  userId: string;
  name: string;
  text: string;
  /** Client-supplied caption ts, retained verbatim; never used for order. */
  clientTs: number;
}

export interface StoredFinalSegment extends SessionFinalInput {
  /** Per-session monotonic server receipt sequence (1-based, stored segments only). */
  serverSeq: number;
  /** Server wall-clock receipt time (ms). */
  serverTs: number;
}

export type AppendResult = "appended" | "overflow" | "frozen" | "unknown";

/** Default bound: segments kept per logical session. */
export const SESSION_TRANSCRIPT_MAX_SEGMENTS = 1000;
/** Default bound: assembled transcript characters kept per logical session. */
export const SESSION_TRANSCRIPT_MAX_CHARS = 100_000;

export interface SessionTranscriptLimits {
  maxSegments: number;
  maxChars: number;
}

export interface SessionTranscriptView {
  /** Assembled `Name: text` lines in server order — the saved-transcript format. */
  transcript: string;
  /** True once any final was refused for size: kept text is NOT complete. */
  incomplete: boolean;
  segmentCount: number;
  /** Final segments refused for size (count only; their text is not kept). */
  overflowCount: number;
  segments: readonly StoredFinalSegment[];
}

function scopeKey(scope: SessionScope): string {
  return `${scope.workspaceId}\n${scope.zoneId}\n${scope.sessionId}`;
}

function lineOf(segment: SessionFinalInput): string {
  return `${segment.name}: ${segment.text}`;
}

class SessionTranscript {
  readonly segments: StoredFinalSegment[] = [];
  chars = 0;
  overflowCount = 0;
  frozen = false;

  constructor(private readonly limits: SessionTranscriptLimits) {}

  append(
    input: SessionFinalInput,
    serverTs: number,
  ): "appended" | "overflow" | "frozen" {
    if (this.frozen) return "frozen";
    const line = lineOf(input);
    const separator = this.segments.length > 0 ? 1 : 0;
    if (
      this.incomplete ||
      this.segments.length + 1 > this.limits.maxSegments ||
      this.chars + separator + line.length > this.limits.maxChars
    ) {
      this.overflowCount += 1;
      return "overflow";
    }
    this.segments.push({
      ...input,
      serverSeq: this.segments.length + 1,
      serverTs,
    });
    this.chars += separator + line.length;
    return "appended";
  }

  get incomplete(): boolean {
    return this.overflowCount > 0;
  }

  view(): SessionTranscriptView {
    return {
      transcript: this.segments.map((s) => lineOf(s)).join("\n"),
      incomplete: this.incomplete,
      segmentCount: this.segments.length,
      overflowCount: this.overflowCount,
      segments: this.segments.map((s) => ({ ...s })),
    };
  }
}

/**
 * All session transcripts for one office process (one workspace room).
 * Keyed by the full scope, so another zone's or another session's lines
 * can never be read or appended through this one.
 */
export class SessionTranscriptStore {
  private readonly sessions = new Map<string, SessionTranscript>();
  private readonly limits: SessionTranscriptLimits;

  constructor(limits: Partial<SessionTranscriptLimits> = {}) {
    this.limits = {
      maxSegments: limits.maxSegments ?? SESSION_TRANSCRIPT_MAX_SEGMENTS,
      maxChars: limits.maxChars ?? SESSION_TRANSCRIPT_MAX_CHARS,
    };
  }

  /** Start an empty transcript for a freshly minted session. Idempotent. */
  begin(scope: SessionScope): void {
    const key = scopeKey(scope);
    if (!this.sessions.has(key)) this.sessions.set(key, new SessionTranscript(this.limits));
  }

  /**
   * Append one final in server receipt order. `"overflow"` means the
   * bound was hit: the segment is refused, kept lines stay intact, and
   * the session reads `incomplete` from then on.
   */
  append(scope: SessionScope, input: SessionFinalInput, serverTs: number): AppendResult {
    const session = this.sessions.get(scopeKey(scope));
    if (!session) return "unknown";
    return session.append(input, serverTs);
  }

  /** The kept view of a session, or undefined when unknown/released. */
  view(scope: SessionScope): SessionTranscriptView | undefined {
    return this.sessions.get(scopeKey(scope))?.view();
  }

  /** Make a rotated-out session's kept segments immutable. */
  freeze(scope: SessionScope): void {
    const session = this.sessions.get(scopeKey(scope));
    if (session) session.frozen = true;
  }

  /** Drop a session's kept segments (successful save, expiry, eviction). */
  release(scope: SessionScope): void {
    this.sessions.delete(scopeKey(scope));
  }

  /** Drop every session transcript (room dispose). */
  releaseAll(): void {
    this.sessions.clear();
  }

  /** Sessions currently held (test seam / memory accounting). */
  get size(): number {
    return this.sessions.size;
  }
}
