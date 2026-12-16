import { CaptionAck, CaptionSend, CLIENT_MESSAGE, type CaptionAck as CaptionAckView } from "@office/shared";

/** The room surface captions need; the office room satisfies it structurally. */
export interface CaptionSenderRoom {
  send(type: string, message: unknown): void;
}

/**
 * Monotonic accepted-send counters (V2-3B.1 second-speaker follow-up): segments
 * that passed sender validation (non-blank after trim, schema-parsed) and were
 * handed to the room socket, by finality, for the page's lifetime. This is
 * deliberately distinct from recognizer segments reaching the send path:
 * empty results count there but never here, and never reach the server.
 * Counts only — never text.
 */
let acceptedInterim = 0;
let acceptedFinal = 0;

/** Snapshot of the monotonic accepted-send counters (see above). */
export function acceptedSendCounts(): { acceptedInterim: number; acceptedFinal: number } {
  return { acceptedInterim, acceptedFinal };
}

/**
 * Interim throttle (V2-3B resume diagnosis): the server rate-limits
 * `caption_send` over the office room per client (30/s shared across interims
 * and finals) and DROPS over-budget segments — including finals unlucky
 * enough to land in an interim flood at a burst end (sandbox-instrumented,
 * 14 Dec 2026: `rateLimitedFinal` observed twice, each after a run of dropped
 * interims). Finals are the record and must never starve: they always send
 * immediately. Interims are ephemeral hypotheses, so they are spaced to at
 * most one per 125ms (8/s) and excess ones are dropped here instead of
 * consuming the budget the final needs. Dropped interims do not count as
 * accepted sends. The server limiter stays as the safeguard.
 */
export const INTERIM_MIN_INTERVAL_MS = 125;
let lastInterimSentAt = Number.NEGATIVE_INFINITY;

/**
 * Durable scoped sending (V2-3B.2). When a session context is set (the
 * server-issued session id from the token response or a `call_session`
 * announcement, plus the bound microphone track id), sends carry the
 * stable identity group: one `segmentId` per utterance (interims and
 * the final share it), a per-(session, track) `clientSeq` assigned at
 * utterance start, and the track id. Finals stay pending until the
 * server's post-commit `caption_ack`; unacknowledged finals retry the
 * identical payload a bounded number of times (on reconnect). Without a
 * context, sends are the exact legacy payload — older flows unchanged.
 */
export interface CaptionSessionContext {
  sessionId: string;
  trackId?: string;
}

/** Bounded retry: total sends per pending final, including the first. */
export const CAPTION_MAX_ATTEMPTS = 3;
/** Pending finals retained for retry (mirrors the finals mirror bound). */
export const CAPTION_PENDING_MAX = 1000;

let context: CaptionSessionContext | null = null;
const closedSessions = new Set<string>();
const seqByTrack = new Map<string, number>();
let openSegment: { segmentId: string; trackId: string; clientSeq: number } | null = null;
let segmentCounter = 0;

interface PendingFinal {
  payload: CaptionSend;
  room: CaptionSenderRoom;
  attempts: number;
  sessionId: string;
}
const pending = new Map<string, PendingFinal>();

let ackedFinals = 0;
let droppedPending = 0;

function makeSegmentId(): string {
  segmentCounter += 1;
  const random =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${segmentCounter}`;
  return `seg-${random}`.slice(0, 120);
}

function newSegment(trackId: string): { segmentId: string; trackId: string; clientSeq: number } {
  const clientSeq = (seqByTrack.get(trackId) ?? 0) + 1;
  seqByTrack.set(trackId, clientSeq);
  return { segmentId: makeSegmentId(), trackId, clientSeq };
}

function clearPendingForSession(sessionId: string): void {
  for (const [segmentId, entry] of pending) {
    if (entry.sessionId === sessionId) pending.delete(segmentId);
  }
}

/**
 * Replace the sending context (join/start-capture). Switching session
 * or track discards stale pending finals and the open utterance, so a
 * previous call's packets can never ride into the next session.
 */
export function setCaptionSessionContext(next: CaptionSessionContext | null): void {
  const previous = context;
  context = next;
  if (previous?.sessionId !== next?.sessionId) {
    if (previous) clearPendingForSession(previous.sessionId);
    seqByTrack.clear();
    openSegment = null;
    if (next) closedSessions.delete(next.sessionId);
  } else {
    // Same session, explicit (re)start of capture (join/resume): lift a
    // prior drained fence for THIS session — the user explicitly
    // resumed after an ending was announced (lead correction: a failed
    // end must not strand the call's capture until rejoin).
    if (next) closedSessions.delete(next.sessionId);
    if (previous?.trackId !== next?.trackId) {
      openSegment = null;
    }
  }
  if (next === null) {
    pending.clear();
    openSegment = null;
    seqByTrack.clear();
  }
}

/**
 * A `call_session` announcement for an existing context: adopt its
 * session id (keeping the bound track) or fence a closed/drained one.
 * Closing stops all further sends for that session at the sender.
 */
export function announceCaptionSession(sessionId: string, state: "active" | "drained" | "closed"): void {
  if (state === "drained") {
    // Draining is not closed (V2-3B.3 lead correction): fence NEW
    // sends and discard the open utterance, but RETAIN pending finals
    // so the store can flush them to the server before its snapshot.
    // Clearing them here silently dropped a peer's just-spoken last
    // line when another participant ended the meeting.
    closedSessions.add(sessionId);
    if (context?.sessionId === sessionId) openSegment = null;
    return;
  }
  if (state === "closed") {
    closedSessions.add(sessionId);
    clearPendingForSession(sessionId);
    if (context?.sessionId === sessionId) openSegment = null;
    return;
  }
  closedSessions.delete(sessionId);
  if (context?.sessionId !== sessionId) {
    if (context) clearPendingForSession(context.sessionId);
    seqByTrack.clear();
    openSegment = null;
    context = { sessionId, trackId: context?.trackId };
  }
}

/** Mark a session closed without a full announcement (defensive fence). */
export function captionSessionClosed(sessionId: string): void {
  announceCaptionSession(sessionId, "closed");
}

/** The session the sender would currently scope sends to, if any. */
export function currentCaptionSessionId(): string | null {
  return context?.sessionId ?? null;
}

/** True once this sender has fenced the session (closed/drained). */
export function isCaptionSessionClosed(sessionId: string): boolean {
  return closedSessions.has(sessionId);
}

/** Scoped identity of one pending final, for strict ack matching. */
interface PendingIdentity {
  sessionId: string;
  segmentId: string;
  trackId?: string;
  clientSeq?: number;
}

function payloadIdentity(payload: CaptionSend): PendingIdentity | null {
  if (typeof payload.segmentId !== "string" || typeof payload.sessionId !== "string") return null;
  return {
    sessionId: payload.sessionId,
    segmentId: payload.segmentId,
    trackId: payload.trackId,
    clientSeq: payload.clientSeq,
  };
}

/**
 * Strict ack match (V2-3B.3 lead correction): the ack must name the
 * same session/segment, and the same track/sequence whenever the ack
 * carries them (the server echoes all four on scoped acks). Only
 * `stored`/`duplicate` count as confirmed delivery — a rejected,
 * overflowed, conflicted or mismatched ack leaves the pending entry
 * retained for retry/recovery and never resolves a flush waiter.
 */
function ackMatches(
  ack: { sessionId: string; segmentId: string; trackId?: string; clientSeq?: number },
  identity: PendingIdentity,
): boolean {
  return (
    ack.sessionId === identity.sessionId &&
    ack.segmentId === identity.segmentId &&
    (ack.trackId === undefined || ack.trackId === identity.trackId) &&
    (ack.clientSeq === undefined || ack.clientSeq === identity.clientSeq)
  );
}

let negativeAcks = 0;

/**
 * Flush waiters (V2-3B.3): resolvers notified only by a strictly
 * matching positive ack, even if the pending entry was already cleared
 * (session fence at meeting end) — the waiter tracks its own scoped
 * identities, so a cleared pending map can never fake a flush.
 */
const ackWaiters = new Set<{
  remaining: Map<string, PendingIdentity>;
  resolve: () => void;
}>();

/** Consume one post-commit acknowledgement (parsed by the caller). */
export function handleCaptionAck(ack: CaptionAckView): void {
  const parsed = CaptionAck.safeParse(ack);
  if (!parsed.success) return;
  const data = parsed.data;
  if (data.status !== "stored" && data.status !== "duplicate") {
    // Negative outcome (rejected/overflow/conflict/unscoped): the
    // final is NOT confirmed stored. Retain it for retry/recovery.
    negativeAcks += 1;
    return;
  }
  const entry = pending.get(data.segmentId);
  if (entry) {
    const identity = payloadIdentity(entry.payload);
    if (identity && ackMatches(data, identity) && pending.delete(data.segmentId)) {
      ackedFinals += 1;
    }
  }
  for (const waiter of [...ackWaiters]) {
    const identity = waiter.remaining.get(data.segmentId);
    if (identity && ackMatches(data, identity)) {
      waiter.remaining.delete(data.segmentId);
      if (waiter.remaining.size === 0) {
        ackWaiters.delete(waiter);
        waiter.resolve();
      }
    }
  }
}

/** Bounded wait at "End meeting" for pending finals to commit (V2-3B.3). */
export const END_FLUSH_TIMEOUT_MS = 2000;

/**
 * Drain pending finals before an end post (V2-3B.3): resend each pending
 * final for the session once (identical payload), then wait — bounded by
 * `timeoutMs` — for their post-commit acks. Resolves with how many are
 * still unacked at the bound; never throws and never blocks past the
 * bound. With nothing pending it resolves immediately (the common case,
 * so explicit End and last-person-out stay prompt). An ack that arrives
 * after the pending entry was fenced/cleared still counts (see waiters).
 */
export async function flushPendingCaptions(
  options: { sessionId?: string | null; timeoutMs?: number } = {},
): Promise<{ flushed: number; remaining: number }> {
  // A flush failure must never read as "all confirmed" (lead
  // correction): any unexpected throw reports the captured target
  // count (or the still-pending count) as remaining.
  let targetCount = 0;
  try {
    const timeoutMs = options.timeoutMs ?? END_FLUSH_TIMEOUT_MS;
    const targets: PendingFinal[] = [...pending.values()].filter(
      (entry) => options.sessionId == null || entry.sessionId === options.sessionId,
    );
    targetCount = targets.length;
    if (targets.length === 0) return { flushed: 0, remaining: 0 };
    let flushed = 0;
    for (const entry of targets) {
      entry.attempts += 1;
      try {
        entry.room.send(CLIENT_MESSAGE.captionSend, entry.payload);
        flushed += 1;
      } catch {
        // A dead room cannot flush; the bounded wait below still expires
        // honestly and reports the remainder.
      }
    }
    const remaining = new Map<string, PendingIdentity>();
    for (const entry of targets) {
      const identity = payloadIdentity(entry.payload);
      if (identity) remaining.set(identity.segmentId, identity);
    }
    // Acks already consumed between capture and send do not count: only
    // acks after this call starts resolve the waiter. Finals committed
    // before the flush were acked and left `pending`, so they are not
    // targets at all.
    await new Promise<void>((resolve) => {
      if (remaining.size === 0) {
        resolve();
        return;
      }
      const waiter = { remaining, resolve };
      ackWaiters.add(waiter);
      setTimeout(() => {
        ackWaiters.delete(waiter);
        resolve();
      }, Math.max(0, timeoutMs));
    });
    return { flushed, remaining: remaining.size };
  } catch {
    return {
      flushed: 0,
      remaining: Math.max(targetCount, pendingFinalPayloads(options.sessionId).length),
    };
  }
}

/**
 * Resend unacknowledged finals once each, bounded by
 * `CAPTION_MAX_ATTEMPTS` total sends. Called on (re)connect with the
 * current room; exhausted entries drop (counted, never text).
 */
export function retryPendingCaptions(room?: CaptionSenderRoom): number {
  let resent = 0;
  for (const [segmentId, entry] of [...pending]) {
    if (entry.attempts >= CAPTION_MAX_ATTEMPTS) {
      pending.delete(segmentId);
      droppedPending += 1;
      continue;
    }
    const target = room ?? entry.room;
    entry.room = target;
    entry.attempts += 1;
    target.send(CLIENT_MESSAGE.captionSend, entry.payload);
    resent += 1;
  }
  return resent;
}

/**
 * Pending finals for one session (V2-3B.3 lead correction): identity +
 * text, for building an explicit recovery copy when a flush could not
 * confirm delivery. Callers must apply the same origin binding and
 * never-auto-submit rules as any recovered transcript.
 */
export function pendingFinalPayloads(
  sessionId?: string | null,
): { segmentId: string; text: string }[] {
  return [...pending.values()]
    .filter((entry) => sessionId == null || entry.sessionId === sessionId)
    .flatMap((entry) =>
      typeof entry.payload.segmentId === "string"
        ? [{ segmentId: entry.payload.segmentId, text: entry.payload.text }]
        : [],
    );
}

/** Counts only — never text. */
export function pendingCaptionCounts(): {
  pending: number;
  ackedFinals: number;
  droppedPending: number;
  negativeAcks: number;
} {
  return { pending: pending.size, ackedFinals, droppedPending, negativeAcks };
}

/** Test seam: reset sender session state (counters stay monotonic). */
export function resetCaptionSenderForTests(): void {
  context = null;
  closedSessions.clear();
  seqByTrack.clear();
  openSegment = null;
  pending.clear();
  for (const waiter of ackWaiters) waiter.resolve();
  ackWaiters.clear();
  lastInterimSentAt = Number.NEGATIVE_INFINITY;
}

/**
 * Send one recognizer segment over the office room as `caption_send`. Blank text is
 * dropped (false) so interim cleanups never reach the server; anything else is parsed
 * with the shared schema before it goes on the wire. With a session context the
 * payload is scoped (see above); a closed context drops every send.
 */
export function sendCaption(
  room: CaptionSenderRoom,
  text: string,
  final: boolean,
  offsets?: { startMs?: number; endMs?: number },
): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return false;
  const now = Date.now();
  const ctx = context;
  if (ctx && closedSessions.has(ctx.sessionId)) return false;
  if (!final) {
    if (now - lastInterimSentAt < INTERIM_MIN_INTERVAL_MS) return false;
    lastInterimSentAt = now;
  }
  let payload: CaptionSend;
  if (ctx?.trackId) {
    let segment: { segmentId: string; trackId: string; clientSeq: number };
    if (!final) {
      if (!openSegment || openSegment.trackId !== ctx.trackId) {
        openSegment = newSegment(ctx.trackId);
      }
      segment = openSegment;
    } else {
      segment =
        openSegment && openSegment.trackId === ctx.trackId
          ? openSegment
          : newSegment(ctx.trackId);
    }
    payload = CaptionSend.parse({
      text: trimmed,
      final,
      ts: now,
      sessionId: ctx.sessionId,
      segmentId: segment.segmentId,
      trackId: ctx.trackId,
      clientSeq: segment.clientSeq,
      ...(offsets?.startMs !== undefined ? { startMs: offsets.startMs } : {}),
      ...(offsets?.endMs !== undefined ? { endMs: offsets.endMs } : {}),
    });
    room.send(CLIENT_MESSAGE.captionSend, payload);
    if (final) {
      if (pending.size >= CAPTION_PENDING_MAX) {
        const oldest = pending.keys().next().value;
        if (oldest !== undefined) {
          pending.delete(oldest);
          droppedPending += 1;
        }
      }
      pending.set(segment.segmentId, { payload, room, attempts: 1, sessionId: ctx.sessionId });
      openSegment = null;
      acceptedFinal += 1;
    } else {
      acceptedInterim += 1;
    }
    return true;
  }
  payload = CaptionSend.parse({ text: trimmed, final, ts: now });
  room.send(CLIENT_MESSAGE.captionSend, payload);
  if (final) acceptedFinal += 1;
  else acceptedInterim += 1;
  return true;
}
