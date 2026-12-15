/**
 * Ordered, bounded transcript for ONE logical call session (V2-3B.2):
 * scoped to workspace + zone + the server-issued session id, held by the
 * one office process, in arrival order. This replaces the callable-zone
 * buffer for live meetings: the old per-zone `TranscriptBuffer` dropped
 * its oldest lines silently past 500 segments, so a long meeting saved a
 * truncated transcript presented as complete.
 *
 * Scoped sends (V2-3B.2 durable transcripts) carry sessionId,
 * segmentId, trackId and clientSeq (shared `CaptionSend`); this
 * in-memory store applies the same dedupe/conflict/gap rules as the
 * Postgres store, while legacy sends (no identity group) keep the
 * original append-only behaviour:
 *
 * - Identity: each stored final carries the authenticated server user id
 *   and display name read from the room player at receipt, so attribution
 *   survives socket/session changes and a speaker's rejoin under a new
 *   connection. Nothing is inferred from client text, names in the text
 *   or equal (text, ts) pairs.
 * - Order/time: `serverSeq` is a per-session monotonic sequence assigned
 *   in server receipt order; `serverTs` is the receipt wall clock. The
 *   client timestamp is retained as supplied but never orders segments.
 * - Repetition: genuine repeated utterances (same text, different
 *   segment ids) are stored as separate segments. A scoped segment
 *   retried with the same id and content is a duplicate (no new row);
 *   the same id/sequence with different content is a conflict.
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
  /**
   * V2-3B.2 stable segment identity (scoped sends only). Present =
   * durable-scoped append: dedupe/conflict rules apply and repeated
   * text with a different id is a genuine new segment. Absent =
   * legacy append, exactly the pre-3B.2 behaviour.
   */
  segmentId?: string;
  trackId?: string;
  clientSeq?: number;
  /** Recognizer offsets when real; absent = unknown (never fabricated). */
  startMs?: number;
  endMs?: number;
}

export interface StoredFinalSegment extends SessionFinalInput {
  /** Per-session monotonic server receipt sequence (1-based, stored segments only). */
  serverSeq: number;
  /** Server wall-clock receipt time (ms). */
  serverTs: number;
}

export type AppendResult =
  | "appended"
  | "duplicate"
  | "conflict"
  | "overflow"
  | "frozen"
  | "unknown";

/** Scoped append outcome with the stored segment when one exists. */
export interface ScopedAppendOutcome {
  result: AppendResult;
  segment?: StoredFinalSegment;
  /** Machine-readable refusal reason for conflict; never text. */
  reason?: string;
}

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
  /**
   * True when capture is provably incomplete: a final was refused for
   * size, or a per-track client sequence has a gap (a numbered segment
   * is missing). Kept text is then NOT a complete record.
   */
  incomplete: boolean;
  segmentCount: number;
  /** Final segments refused for size (count only; their text is not kept). */
  overflowCount: number;
  /** Missing per-track client sequences (count only). */
  gapCount: number;
  segments: readonly StoredFinalSegment[];
  /** Authenticated user ids bound to this session (participants). */
  participantUserIds: readonly string[];
}

export interface ParticipantBinding {
  userId: string;
  name: string;
  trackId?: string;
}

export type BindResult =
  | { ok: true }
  | { ok: false; reason: "track_conflict" | "unknown" };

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
  /** Bound participants by authenticated user id (V2-3B.2). */
  readonly participants = new Map<string, { name: string }>();
  /** Track id -> owning authenticated user id, per session. */
  readonly trackOwners = new Map<string, string>();

  constructor(private readonly limits: SessionTranscriptLimits) {}

  bind(binding: ParticipantBinding): BindResult {
    if (binding.trackId !== undefined) {
      const owner = this.trackOwners.get(binding.trackId);
      if (owner !== undefined && owner !== binding.userId) {
        return { ok: false, reason: "track_conflict" };
      }
      this.trackOwners.set(binding.trackId, binding.userId);
    }
    this.participants.set(binding.userId, { name: binding.name });
    return { ok: true };
  }

  private segmentById(segmentId: string): StoredFinalSegment | undefined {
    return this.segments.find((s) => s.segmentId === segmentId);
  }

  private segmentBySeq(trackId: string, clientSeq: number): StoredFinalSegment | undefined {
    return this.segments.find((s) => s.trackId === trackId && s.clientSeq === clientSeq);
  }

  /** Missing sequence numbers across all scoped tracks (1..max per track). */
  gapCount(): number {
    const byTrack = new Map<string, Set<number>>();
    for (const segment of this.segments) {
      if (segment.trackId === undefined || segment.clientSeq === undefined) continue;
      const seqs = byTrack.get(segment.trackId) ?? new Set<number>();
      seqs.add(segment.clientSeq);
      byTrack.set(segment.trackId, seqs);
    }
    let gaps = 0;
    for (const seqs of byTrack.values()) {
      const max = Math.max(...seqs);
      gaps += max - seqs.size;
    }
    return gaps;
  }

  appendScoped(
    input: SessionFinalInput,
    serverTs: number,
  ): ScopedAppendOutcome {
    if (this.frozen) return { result: "frozen" };
    const scoped =
      input.segmentId !== undefined &&
      input.trackId !== undefined &&
      input.clientSeq !== undefined;
    if (scoped) {
      // Track ownership is part of identity: a track bound to another
      // authenticated user can never write into this session.
      const owner = this.trackOwners.get(input.trackId!);
      if (owner !== undefined && owner !== input.userId) {
        return { result: "conflict", reason: "track_conflict" };
      }
      const existing = this.segmentById(input.segmentId!);
      if (existing) {
        const same =
          existing.userId === input.userId &&
          existing.trackId === input.trackId &&
          existing.clientSeq === input.clientSeq &&
          existing.text === input.text;
        if (!same) return { result: "conflict", reason: "segment_conflict" };
        return { result: "duplicate", segment: { ...existing } };
      }
      const seqHolder = this.segmentBySeq(input.trackId!, input.clientSeq!);
      if (seqHolder) {
        return { result: "conflict", reason: "sequence_conflict" };
      }
    }
    const line = lineOf(input);
    const separator = this.segments.length > 0 ? 1 : 0;
    if (
      this.overflowCount > 0 ||
      this.segments.length + 1 > this.limits.maxSegments ||
      this.chars + separator + line.length > this.limits.maxChars
    ) {
      this.overflowCount += 1;
      // A refused scoped final still proves its sender/track participated.
      if (scoped) this.bind({ userId: input.userId, name: input.name, trackId: input.trackId });
      return { result: "overflow" };
    }
    const segment: StoredFinalSegment = {
      ...input,
      serverSeq: this.segments.length + 1,
      serverTs,
    };
    this.segments.push(segment);
    this.chars += separator + line.length;
    if (scoped) {
      this.bind({ userId: input.userId, name: input.name, trackId: input.trackId });
    } else {
      // Legacy appends carry no track, but the speaker is still a
      // session participant for broadcast/access accounting.
      this.participants.set(input.userId, { name: input.name });
    }
    return { result: "appended", segment: { ...segment } };
  }

  append(
    input: SessionFinalInput,
    serverTs: number,
  ): AppendResult {
    return this.appendScoped(input, serverTs).result;
  }

  get incomplete(): boolean {
    return this.overflowCount > 0 || this.gapCount() > 0;
  }

  view(): SessionTranscriptView {
    return {
      transcript: this.segments.map((s) => lineOf(s)).join("\n"),
      incomplete: this.incomplete,
      segmentCount: this.segments.length,
      overflowCount: this.overflowCount,
      gapCount: this.gapCount(),
      segments: this.segments.map((s) => ({ ...s })),
      participantUserIds: [...this.participants.keys()],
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

  /** Scoped append with outcome detail (`duplicate`/`conflict` carry no new row). */
  appendScoped(
    scope: SessionScope,
    input: SessionFinalInput,
    serverTs: number,
  ): ScopedAppendOutcome {
    const session = this.sessions.get(scopeKey(scope));
    if (!session) return { result: "unknown" };
    return session.appendScoped(input, serverTs);
  }

  /**
   * Bind an authenticated participant (and optionally their track) to a
   * session. Speaker identity always comes from the authenticated room
   * player; the track id is a consistency binding, never proof of
   * media origin (see the durable-transcript report limits).
   */
  bindParticipant(scope: SessionScope, binding: ParticipantBinding): BindResult {
    const session = this.sessions.get(scopeKey(scope));
    if (!session) return { ok: false, reason: "unknown" };
    return session.bind(binding);
  }

  /** Bound participant user ids of a session (empty when unknown). */
  participantsOf(scope: SessionScope): string[] {
    const session = this.sessions.get(scopeKey(scope));
    return session ? [...session.participants.keys()] : [];
  }

  isParticipant(scope: SessionScope, userId: string): boolean {
    return this.sessions.get(scopeKey(scope))?.participants.has(userId) ?? false;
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
