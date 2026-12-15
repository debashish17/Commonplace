import { randomUUID } from "node:crypto";
import { ZONES, type ZoneType } from "@office/shared";
import type { SessionScope, SessionTranscriptStore } from "./sessionTranscript.js";
import type { CallEndAttemptOutcome } from "./endAttempt.js";

/**
 * The authoritative logical call session (Phase 4A.3 live-end fix): one
 * active session per office room and callable zone, minted by this server
 * and handed to every participant's LiveKit token as `metadata` (see
 * `tokens.ts`). Every participant of one logical meeting therefore holds
 * the SAME id and posts it as the `POST /meetings` idempotency key, so
 * concurrent ends, retries after a lost response and the last-person-out
 * path single-winner through the existing atomic save. The id is
 * deliberately not the LiveKit room SID: a LiveKit room (`room.getSid()`
 * in livekit-client 2.23) can outlive the logical meeting (participants
 * still connected, or the server-side empty-room timeout not yet elapsed),
 * so SID equality must never merge two logical meetings.
 *
 * Lifecycle: created when a callable zone is first occupied or a call
 * token is issued for it; closed by the first successful live save for
 * the session (which also clears the zone transcript buffer); rotated
 * when the zone empties, so the next occupation mints a fresh id even
 * with identical words. Rotation captures a bounded immutable snapshot
 * of the buffered finals, kept (keyed by session id, per zone) until
 * that session saves or the snapshot expires: the last-out post lands
 * after the rotation that triggered it, and a held post must still find
 * its complete finals even if the room is reused meanwhile — a stale
 * partial client transcript must never silently win for an expired
 * session. Disconnect/reconnect inside the Colyseus window does not
 * rotate it (the player stays in the room state), and a rejoin fetches
 * a token carrying the same active id. Finals are buffered only while
 * a session is active for the zone (see `transcript.ts` fencing), so
 * captions after a close cannot leak into the next meeting's buffer.
 *
 * Limits (in-memory by design for this task): the registry and the
 * transcript buffers live in the one office process. A server restart
 * forgets active sessions and buffered finals; already-saved meetings
 * still replay by their persisted request key. An end carrying a
 * newly minted live key this process no longer knows (restart, expiry
 * or eviction) is rejected by `POST /meetings` as recoverable instead
 * of silently saving the client's possibly partial copy — see
 * `LIVE_SESSION_KEY_PREFIX` below. Legacy unprefixed keys (pre-fix
 * mints and ordinary pasted submissions) keep their old behaviour.
 * Remaining clients are not told when a session closes while they
 * stay in the room — rotating their identity mid-room needs an
 * additive shared contract (see docs/reports/v2/PHASE_4-LIVE-END.md).
 *
 * Shared-transcript fix (V2-3B.2): when constructed with a
 * `SessionTranscriptStore`, each session's finals live in that bounded
 * store keyed by workspace/zone/session (see `sessionTranscript.ts`)
 * instead of the legacy per-zone string buffer; `lookupWithTranscript`
 * then also reports `incomplete` when the size bound refused lines.
 *
 * Live-recovery fix (Phase 4A.3 follow-up): newly minted session ids
 * carry the `live:` prefix inside the existing idempotency-key string
 * field, so `POST /meetings` can distinguish a live end (which is only
 * complete with this server's authoritative finals) from an ordinary
 * pasted submission key. The prefix is part of the session id itself:
 * token metadata, the client's posted key and the saved
 * `clientRequestId` all carry it verbatim, and a committed prefixed
 * key replays like any other.
 */
export type CallSessionState = "active" | "closed";

export interface CallSession {
  id: string;
  zoneId: string;
  state: CallSessionState;
}

/** A session lookup for the live-end path: transcript plus safe counts only. */
export interface CallSessionLookup {
  session: CallSession;
  transcript: string;
  incomplete?: boolean;
  segmentCount?: number;
  overflowCount?: number;
  gapCount?: number;
  /** Bound/segment participant user ids when the store knows them. */
  participantUserIds?: readonly string[];
}

const CALLABLE_ZONE_TYPES: ReadonlySet<ZoneType> = new Set([
  "meeting_room",
  "customer_room",
  "project_room",
]);

export function isCallSessionZone(zoneId: string): boolean {
  const zone = ZONES.find((candidate) => candidate.id === zoneId);
  return zone !== undefined && CALLABLE_ZONE_TYPES.has(zone.type);
}

/**
 * The room surface the token endpoint and `POST /meetings` need.
 * `OfficeRoom` satisfies it structurally; test stubs may not, in which
 * case callers fall back to an ephemeral id / no substitution.
 */
export interface CallSessionRoom {
  sessionIdForZone(zoneId: string): string;
  callSession(zoneId: string): CallSession | undefined;
  callTranscript(zoneId: string): string;
  /**
   * The session named by a submission key plus the authoritative finals
   * for it: the live buffer for the active session, the immutable
   * snapshot for a drained one. Undefined when the key names neither.
   */
  callSessionForKey(
    zoneId: string,
    sessionId: string,
  ): CallSessionLookup | undefined;
  closeCallSession(zoneId: string, sessionId: string): boolean;
  /** Optional (V2-3B.2): announce session state to the zone's clients. */
  announceCallSession?(
    zoneId: string,
    sessionId: string,
    state: "active" | "drained" | "closed",
    onlyClientSessionId?: string,
  ): void;
  /**
   * Optional (V2-3B.3 completion): begin or join the participant
   * confirmation attempt for a live end. Null when no admitted
   * connection is present to ask (legacy/no-room fallback applies).
   */
  beginCallEndAttempt?(
    zoneId: string,
    sessionId: string,
    waitMs: number,
  ): { attemptId: string; outcome: Promise<CallEndAttemptOutcome> } | null;
}

export function roomCallSessions(room: unknown): CallSessionRoom | null {
  if (!room || typeof room !== "object") return null;
  const candidate = room as Partial<CallSessionRoom>;
  if (
    typeof candidate.sessionIdForZone === "function" &&
    typeof candidate.callSession === "function" &&
    typeof candidate.callTranscript === "function" &&
    typeof candidate.callSessionForKey === "function" &&
    typeof candidate.closeCallSession === "function"
  ) {
    return candidate as CallSessionRoom;
  }
  return null;
}

/**
 * Prefix carried by every newly minted live session id (and therefore
 * by the `idempotencyKey` a live end posts). `POST /meetings` uses it
 * to tell a live end apart from an ordinary pasted submission key
 * within the existing string field — no wire or schema change. Keys
 * without it are legacy/ordinary and keep the pre-fix behaviour.
 */
export const LIVE_SESSION_KEY_PREFIX = "live:";

/** True when a submission key is a newly minted live-session key. */
export function isLiveSessionKey(key: string): boolean {
  return key.startsWith(LIVE_SESSION_KEY_PREFIX);
}

/** Mints a fresh live session id, prefixed so live ends are recognisable. */
export function mintLiveSessionId(): string {
  return `${LIVE_SESSION_KEY_PREFIX}${randomUUID()}`;
}

/** How long a rotated session's closing snapshot stays substitutable. */
export const LIVE_DRAIN_TTL_MS = 10 * 60_000;
/** Bounded retention: snapshots kept per zone after rotation. */
export const LIVE_DRAIN_MAX_PER_ZONE = 3;

interface DrainedSnapshot {
  session: CallSession;
  transcript: string;
  expiresAt: number;
}

/**
 * Per-office-room registry: at most one active session per zone, plus a
 * bounded list of drained snapshots (rotated-out sessions whose meeting
 * has not saved yet). The drain exists for the last-person-out path: the
 * tick that empties a zone rotates its session in the same batch whose
 * snapshot tells the last leaver to post, so the post necessarily lands
 * after rotation — and a held or slow post may land after the room has
 * been reused and a successor session minted. Keying snapshots by
 * session id (never by zone alone) keeps each closing transcript
 * immutable and attributable to its own session until it saves or
 * expires; minting a successor never discards another session's snapshot.
 */
export interface CallSessionRegistryOptions {
  /**
   * V2-3B.2 bounded session transcripts (see `sessionTranscript.ts`).
   * When given, the registry owns each session's lifecycle into the
   * store: begun at mint, frozen at rotation, released on close,
   * expiry or eviction; lookups read the store's kept segments (with
   * the `incomplete` flag) instead of the legacy zone string. Omitted:
   * the pre-existing callback behaviour, unchanged.
   */
  store?: SessionTranscriptStore;
  /** Workspace scope for store keys; the owning room supplies its id. */
  workspaceId?: () => string;
}

export class CallSessionRegistry {
  private readonly active = new Map<string, CallSession>();
  private readonly drained = new Map<string, DrainedSnapshot[]>();
  private readonly store: SessionTranscriptStore | undefined;
  private readonly workspaceId: () => string;

  constructor(
    private readonly clearZone: (zoneId: string) => void,
    private readonly transcriptOf: (zoneId: string) => string = () => "",
    private readonly now: () => number = () => Date.now(),
    options: CallSessionRegistryOptions = {},
  ) {
    this.store = options.store;
    this.workspaceId = options.workspaceId ?? (() => "");
  }

  private scopeOf(session: Pick<CallSession, "id" | "zoneId">): SessionScope {
    return { workspaceId: this.workspaceId(), zoneId: session.zoneId, sessionId: session.id };
  }

  /** The active session for the zone, minting a fresh one when none is active. */
  ensure(zoneId: string): CallSession {
    const current = this.active.get(zoneId);
    if (current) return current;
    this.prune(zoneId);
    // The live buffer starts empty for every minted session (finals are
    // fenced to active sessions, so anything present is a leftover).
    this.clearZone(zoneId);
    const session: CallSession = { id: mintLiveSessionId(), zoneId, state: "active" };
    this.active.set(zoneId, session);
    this.store?.begin(this.scopeOf(session));
    return session;
  }

  /** The active session for the zone, if any (the caption-fence predicate). */
  activeSession(zoneId: string): CallSession | undefined {
    return this.active.get(zoneId);
  }

  /** The active session, or the newest unexpired drained one. */
  current(zoneId: string): CallSession | undefined {
    const active = this.active.get(zoneId);
    if (active) return active;
    this.prune(zoneId);
    const list = this.drained.get(zoneId) ?? [];
    return list[list.length - 1]?.session;
  }

  lookup(zoneId: string, sessionId: string): CallSession | undefined {
    return this.lookupWithTranscript(zoneId, sessionId)?.session;
  }

  /**
   * The named session with its authoritative finals: live buffer text for
   * the active session, the immutable snapshot for a drained one.
   */
  lookupWithTranscript(
    zoneId: string,
    sessionId: string,
  ): CallSessionLookup | undefined {
    const withCounts = (
      session: CallSession,
      view: ReturnType<NonNullable<typeof this.store>["view"]>,
      fallback: string,
    ): CallSessionLookup =>
      view
        ? {
            session,
            transcript: view.transcript,
            incomplete: view.incomplete,
            segmentCount: view.segmentCount,
            overflowCount: view.overflowCount,
            gapCount: view.gapCount,
            participantUserIds: view.participantUserIds,
          }
        : { session, transcript: fallback };
    const active = this.active.get(zoneId);
    if (active && active.id === sessionId) {
      return withCounts(active, this.store?.view(this.scopeOf(active)), this.transcriptOf(zoneId));
    }
    this.prune(zoneId);
    const snapshot = (this.drained.get(zoneId) ?? []).find(
      (entry) => entry.session.id === sessionId,
    );
    if (!snapshot) return undefined;
    return withCounts(
      snapshot.session,
      this.store?.view(this.scopeOf(snapshot.session)),
      snapshot.transcript,
    );
  }

  /**
   * Adopt a persisted active session as this registry's active one
   * (V2-3B.2 restart reopen): the durable store owns the state, the
   * registry only mirrors which session is issuable in this process.
   * No-op when another session is already active here (never replaces
   * a live in-process session with a stale persisted one).
   */
  adopt(session: CallSession): boolean {
    if (session.state !== "active") return false;
    if (this.active.has(session.zoneId)) return false;
    this.active.set(session.zoneId, session);
    this.store?.begin(this.scopeOf(session));
    return true;
  }

  /**
   * Consume the named session after its meeting saved: an active session
   * stops being issuable and its buffer clears; a drained snapshot is
   * dropped so it can never substitute twice. Idempotent and scoped by
   * id, so a racing loser cannot close a successor session.
   */
  close(zoneId: string, sessionId: string): boolean {
    const active = this.active.get(zoneId);
    if (active && active.id === sessionId) {
      active.state = "closed";
      this.active.delete(zoneId);
      this.store?.release(this.scopeOf(active));
      this.clearZone(zoneId);
      return true;
    }
    const list = this.drained.get(zoneId) ?? [];
    const kept = list.filter((entry) => entry.session.id !== sessionId);
    if (kept.length === list.length) return false;
    this.drained.set(zoneId, kept);
    const removed = list.find((entry) => entry.session.id === sessionId);
    if (removed) this.store?.release(this.scopeOf(removed.session));
    return true;
  }

  /**
   * The zone emptied: capture the immutable closing snapshot (the finals
   * buffered up to this tick) and stop issuing the session. Bounded by
   * TTL and per-zone count; pruning is lazy on access.
   */
  rotate(zoneId: string): void {
    const current = this.active.get(zoneId);
    if (!current) return;
    // Capture before leaving the active map: with a store, the kept
    // segments are read through the still-active session; then freeze
    // them so room reuse can never mutate the drained session.
    const transcript =
      this.store?.view(this.scopeOf(current))?.transcript ?? this.transcriptOf(zoneId);
    current.state = "closed";
    this.active.delete(zoneId);
    this.store?.freeze(this.scopeOf(current));
    const snapshot: DrainedSnapshot = {
      session: current,
      transcript,
      expiresAt: this.now() + LIVE_DRAIN_TTL_MS,
    };
    const list = [...(this.drained.get(zoneId) ?? []), snapshot];
    this.drained.set(zoneId, list);
    this.prune(zoneId);
  }

  private prune(zoneId: string): void {
    const list = this.drained.get(zoneId);
    if (!list) return;
    const now = this.now();
    const kept = list.filter((entry) => entry.expiresAt > now).slice(-LIVE_DRAIN_MAX_PER_ZONE);
    // Release evicted sessions' transcripts with their snapshot.
    for (const entry of list) {
      if (!kept.includes(entry)) this.store?.release(this.scopeOf(entry.session));
    }
    if (kept.length === 0) this.drained.delete(zoneId);
    else this.drained.set(zoneId, kept);
  }
}
