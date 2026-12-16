import { Caption, CaptionAck, CaptionSend, CLIENT_MESSAGE, SERVER_MESSAGE } from "@office/shared";

/**
 * Live-call captions on the server (P5-C, ARCHITECTURE.md 12.9): each browser captions its
 * own speaker with the Web Speech API and sends the segments as `caption_send` over the
 * office room. This module broadcasts each segment as `caption` to the people in the
 * speaker's zone and appends the final ones, with the speaker's name, to a buffer:
 * callable zones route into the logical session's bounded transcript
 * (`sessionTranscript.ts`, V2-3B.2 — no silent truncation; overflow is
 * explicit), while non-call zones keep the legacy per-zone buffer below
 * with its pre-existing behaviour intact.
 *
 * Wiring (one line in `OfficeRoom.onCreate`, owned by the lead — see report R1):
 * `this.captions = registerCaptionHandlers(this);`
 * The returned buffer is per-room (per workspace), so zone ids never bleed across
 * workspaces. The open floor (empty zone id) shares one scope, like the rest.
 */

export const NO_SPEECH_NOTICE = "no speech was captured";

/** Interim hypotheses arrive several a second, so captions get the movement-style budget. */
export const CAPTION_RATE_MAX = 30;
export const CAPTION_RATE_WINDOW_MS = 1000;

/**
 * Legacy per-zone buffer cap (non-call zones only since V2-3B.2):
 * oldest segments drop off past this per zone. Callable-zone session
 * transcripts use `SESSION_TRANSCRIPT_MAX_*` instead and never drop
 * silently — see `sessionTranscript.ts`.
 */
export const TRANSCRIPT_SEGMENTS_MAX = 500;

export interface TranscriptSegment {
  name: string;
  text: string;
  ts: number;
}

/** Final segments in arrival order, one `Name: text` line each. */
export function assembleTranscript(segments: readonly TranscriptSegment[]): string {
  return segments.map((segment) => `${segment.name}: ${segment.text}`).join("\n");
}

export class TranscriptBuffer {
  private readonly zones = new Map<string, TranscriptSegment[]>();

  addFinal(zoneId: string, segment: TranscriptSegment): void {
    const kept = this.zones.get(zoneId) ?? [];
    kept.push(segment);
    if (kept.length > TRANSCRIPT_SEGMENTS_MAX) {
      kept.splice(0, kept.length - TRANSCRIPT_SEGMENTS_MAX);
    }
    this.zones.set(zoneId, kept);
  }

  transcript(zoneId: string): string {
    return assembleTranscript(this.zones.get(zoneId) ?? []);
  }

  isEmpty(zoneId: string): boolean {
    return (this.zones.get(zoneId)?.length ?? 0) === 0;
  }

  /**
   * The assembled transcript, clearing the zone; null when nothing was captured (the
   * caller then shows `NO_SPEECH_NOTICE` instead of creating a meeting).
   */
  take(zoneId: string): string | null {
    if (this.isEmpty(zoneId)) return null;
    const text = this.transcript(zoneId);
    this.zones.delete(zoneId);
    return text;
  }

  clear(zoneId: string): void {
    this.zones.delete(zoneId);
  }
}

/** The room surface the caption handler needs; `OfficeRoom` satisfies it structurally. */
export interface CaptionRoomClient {
  sessionId: string;
  send(type: string, message: unknown): void;
}

export interface CaptionRoom {
  onMessage(
    type: string,
    callback: (client: CaptionRoomClient, message: unknown) => void,
  ): void;
  readonly clients: readonly CaptionRoomClient[];
  readonly state: {
    players: {
      /**
       * `userId` is the authenticated server identity (V2-3B.2); real
       * room players always carry it. Optional only so bare test stubs
       * without it keep working — the handler then falls back to the
       * connection session id as the stored user id.
       */
      get(sessionId: string): { name: string; zoneId: string; userId?: string } | undefined;
    };
  };
}

function allow(hits: Map<string, number[]>, sessionId: string, now: number): boolean {
  if (hits.size > 2000) {
    for (const [id, bucket] of hits) {
      if (bucket.length === 0 || bucket[0] <= now - CAPTION_RATE_WINDOW_MS) hits.delete(id);
    }
  }
  const bucket = hits.get(sessionId) ?? [];
  while (bucket.length > 0 && bucket[0] <= now - CAPTION_RATE_WINDOW_MS) bucket.shift();
  if (bucket.length >= CAPTION_RATE_MAX) {
    hits.set(sessionId, bucket);
    return false;
  }
  bucket.push(now);
  hits.set(sessionId, bucket);
  return true;
}

/** One final segment as routed by the caption handler (V2-3B.2). */
export interface RoutedFinal {
  zoneId: string;
  /** Authenticated server user id of the speaker (see `CaptionRoom`). */
  userId: string;
  name: string;
  text: string;
  /** Client-supplied caption ts, retained but never used for order. */
  clientTs: number;
  /** Server wall-clock receipt time (ms). */
  serverTs: number;
}

/** One scoped caption (V2-3B.2) as routed to the session owner. */
export interface ScopedCaptionInput extends RoutedFinal {
  final: boolean;
  sessionId: string;
  segmentId: string;
  trackId: string;
  clientSeq: number;
  startMs?: number;
  endMs?: number;
}

/**
 * Outcome of the session owner's scoped decision. `accepted` finals are
 * committed (or exact duplicates); `overflow` finals are refused for
 * size but still broadcast live to bound participants; everything else
 * is neither stored nor broadcast. Acknowledgements are sent by the
 * handler for finals only, after this decision (i.e. after commit).
 */
export interface ScopedCaptionOutcome {
  accepted: boolean;
  status: "stored" | "duplicate" | "overflow" | "conflict" | "rejected";
  reason?: string;
  serverSeq?: number;
  gap?: boolean;
  incomplete?: boolean;
  keptSegments?: number;
  overflowSegments?: number;
}

export interface CaptionHandlerOptions {
  /**
   * Session fence for finals (Phase 4A.3): return false to keep a final
   * out of every meeting buffer (it still broadcasts live). The office
   * room fences callable zones to their active call session, so captions
   * arriving after a session closed cannot contaminate the next meeting.
   * Omitted means buffer everything, as before.
   */
  fenceFinal?: (zoneId: string) => boolean;
  /**
   * Session-scoped routing for finals (V2-3B.2), taking precedence over
   * `fenceFinal` when it returns a verdict: `"session"` = stored (or
   * refused for size) in the logical session's bounded transcript,
   * `"legacy"` = buffer it in the per-zone `TranscriptBuffer` as before
   * (non-call zones), `"dropped"` = fenced out of every buffer. The
   * segment still broadcasts live in every case.
   */
  appendFinal?: (final: RoutedFinal) => "session" | "legacy" | "dropped";
  /**
   * V2-3B.2 scoped path (takes precedence over `appendFinal` for sends
   * carrying the session identity group): the room validates session,
   * zone, participant and track binding before accepting or
   * broadcasting, commits durable finals transactionally, and the
   * handler acknowledges only after that commit. Scoped sends are
   * serialized per room in receipt order.
   */
  onScopedCaption?: (input: ScopedCaptionInput) => Promise<ScopedCaptionOutcome>;
  /** True for callable (meeting/customer/project) zones. */
  isCallableZone?: (zoneId: string) => boolean;
  /**
   * Bound-to-this-session predicate for scoped broadcasts: recipients
   * (sender included) receive a caption only when bound to the exact
   * session that produced it — never by current-zone membership alone.
   */
  isBoundToSession?: (
    zoneId: string,
    sessionId: string,
    userId: string,
    connectionId: string,
  ) => boolean;
  /**
   * True only when `sessionId` is still the exact active session for
   * `zoneId` at dispatch time (rotation/close fails closed).
   */
  isExactActiveSession?: (
    zoneId: string,
    sessionId: string,
    userId: string,
  ) => boolean | Promise<boolean>;
  /**
   * True only when the sending connection is still the same
   * authenticated player in the immutable input zone at execution /
   * dispatch time. Checked before storage (gates the append) and
   * again before broadcast (a room switch mid-flight fails closed).
   */
  isScopedSenderCurrent?: (
    input: ScopedCaptionInput,
    clientSessionId: string,
  ) => boolean | Promise<boolean>;
}

/**
 * Handle `caption_send` on a room: parse with the shared schema (anything invalid gets
 * `invalid_message`), broadcast the parsed `caption` to the speaker's zone, and buffer
 * the final segments. Returns the room's buffer (a fresh one when omitted).
 */
export function registerCaptionHandlers(
  room: CaptionRoom,
  buffers: TranscriptBuffer = new TranscriptBuffer(),
  options: CaptionHandlerOptions = {},
): TranscriptBuffer {
  const hits = new Map<string, number[]>();
  // Scoped captions serialize here, in receipt order, so concurrent
  // finals (and retries) decide durably one at a time per room.
  let scopedChain: Promise<void> = Promise.resolve();
  const enqueueScoped = (run: () => Promise<void>): void => {
    scopedChain = scopedChain.then(run, run).catch(() => undefined);
  };
  room.onMessage(CLIENT_MESSAGE.captionSend, (client, message) => {
    const parsed = CaptionSend.safeParse(message);
    if (!parsed.success) {
      client.send(SERVER_MESSAGE.error, { code: "invalid_message", message: "bad caption_send" });
      return;
    }
    const player = room.state.players.get(client.sessionId);
    if (!player) return;
    if (!allow(hits, client.sessionId, Date.now())) {
      client.send(SERVER_MESSAGE.error, { code: "rate_limited", message: "too many captions" });
      return;
    }
    // Authenticated identity from the server player record, never from
    // the caption payload or the connection: it stays stable across
    // this speaker's socket changes. The session-id fallback only
    // fires for bare test stubs whose players carry no userId; real
    // room players always carry the authenticated id.
    const userId = player.userId ?? client.sessionId;
    const routed: RoutedFinal = {
      zoneId: player.zoneId,
      userId,
      name: player.name,
      text: parsed.data.text,
      clientTs: parsed.data.ts,
      serverTs: Date.now(),
    };
    const scoped =
      parsed.data.sessionId !== undefined &&
      parsed.data.segmentId !== undefined &&
      parsed.data.trackId !== undefined &&
      parsed.data.clientSeq !== undefined;
    if (scoped && options.onScopedCaption) {
      const input: ScopedCaptionInput = {
        ...routed,
        final: parsed.data.final,
        sessionId: parsed.data.sessionId!,
        segmentId: parsed.data.segmentId!,
        trackId: parsed.data.trackId!,
        clientSeq: parsed.data.clientSeq!,
        ...(parsed.data.startMs !== undefined ? { startMs: parsed.data.startMs } : {}),
        ...(parsed.data.endMs !== undefined ? { endMs: parsed.data.endMs } : {}),
      };
      enqueueScoped(async () => {
        const sendAck = (outcome: ScopedCaptionOutcome): void => {
          if (!input.final) return;
          client.send(
            SERVER_MESSAGE.captionAck,
            CaptionAck.parse({
              sessionId: input.sessionId,
              segmentId: input.segmentId,
              trackId: input.trackId,
              clientSeq: input.clientSeq,
              ...(outcome.serverSeq !== undefined ? { serverSeq: outcome.serverSeq } : {}),
              status: outcome.status,
              ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}),
              ...(outcome.incomplete !== undefined ? { incomplete: outcome.incomplete } : {}),
              ...(outcome.gap !== undefined ? { gap: outcome.gap } : {}),
              ...(outcome.keptSegments !== undefined ? { keptSegments: outcome.keptSegments } : {}),
              ...(outcome.overflowSegments !== undefined
                ? { overflowSegments: outcome.overflowSegments }
                : {}),
            }),
          );
        };
        // Storage gate: the sender must still be the same authenticated
        // player in the immutable input zone/session at execution time
        // (a queued caption from a previous room/session never stores).
        let senderOk = true;
        try {
          senderOk = options.isScopedSenderCurrent
            ? await options.isScopedSenderCurrent(input, client.sessionId)
            : true;
        } catch {
          senderOk = false;
        }
        if (!senderOk) {
          sendAck({ accepted: false, status: "rejected", reason: "stale_sender" });
          return;
        }
        let outcome: ScopedCaptionOutcome;
        try {
          outcome = await options.onScopedCaption!(input);
        } catch {
          sendAck({ accepted: false, status: "rejected", reason: "store_error" });
          return;
        }
        const broadcastable = outcome.accepted || outcome.status === "overflow";
        const isDuplicate = outcome.status === "duplicate";
        if (broadcastable && !isDuplicate) {
          // Dispatch gate (fail closed): route only by the immutable
          // input zone/session, revalidate the exact active session and
          // the sender's current authorization, and deliver only to
          // recipients bound to this session (sender echo included). A
          // room switch or rotation during the append commits durably
          // and acks, but broadcasts nothing anywhere.
          let dispatchOk = true;
          try {
            const exact = options.isExactActiveSession
              ? await options.isExactActiveSession(input.zoneId, input.sessionId, input.userId)
              : true;
            const senderCurrent = options.isScopedSenderCurrent
              ? await options.isScopedSenderCurrent(input, client.sessionId)
              : true;
            const senderBound = options.isBoundToSession
              ? options.isBoundToSession(
                  input.zoneId,
                  input.sessionId,
                  input.userId,
                  client.sessionId,
                )
              : true;
            dispatchOk = exact && senderCurrent && senderBound;
          } catch {
            dispatchOk = false;
          }
          if (dispatchOk) {
            const caption = Caption.parse({
              name: input.name,
              text: parsed.data.text,
              final: parsed.data.final,
              ts: parsed.data.ts,
              userId,
              sessionId: input.sessionId,
              segmentId: input.segmentId,
              trackId: input.trackId,
              clientSeq: input.clientSeq,
              ...(outcome.serverSeq !== undefined ? { serverSeq: outcome.serverSeq } : {}),
            });
            for (const other of room.clients) {
              const otherPlayer = room.state.players.get(other.sessionId);
              if (!otherPlayer || otherPlayer.zoneId !== input.zoneId) continue;
              const otherUserId = otherPlayer.userId ?? other.sessionId;
              if (
                options.isBoundToSession &&
                !options.isBoundToSession(
                  input.zoneId,
                  input.sessionId,
                  otherUserId,
                  other.sessionId,
                )
              ) {
                continue;
              }
              other.send(SERVER_MESSAGE.caption, caption);
            }
          }
        }
        // Post-commit ack goes to the original sender connection even
        // when dispatch was fenced above: it carries ids/status only.
        sendAck(outcome);
      });
      return;
    }
    if (options.onScopedCaption && options.isCallableZone?.(player.zoneId)) {
      // Unscoped legacy send in a callable zone: fail closed. It is
      // never stored and never broadcast — without a session identity
      // the server cannot prove room/session/participant binding, so
      // delivering it zone-wide could disclose speech to unrelated
      // people. (No ack can be formed without a segment identity;
      // scoped senders retry on their own bounded schedule.)
      return;
    }
    const caption = Caption.parse({
      name: player.name,
      text: parsed.data.text,
      final: parsed.data.final,
      ts: parsed.data.ts,
    });
    for (const other of room.clients) {
      if (room.state.players.get(other.sessionId)?.zoneId === player.zoneId) {
        other.send(SERVER_MESSAGE.caption, caption);
      }
    }
    if (!parsed.data.final) return;
    const routedKind = options.appendFinal?.(routed);
    if (routedKind === "legacy" || (routedKind === undefined && options.fenceFinal?.(player.zoneId) !== false)) {
      buffers.addFinal(player.zoneId, {
        name: player.name,
        text: parsed.data.text,
        ts: parsed.data.ts,
      });
    }
    // "session" (stored or size-refused) and "dropped" (fenced) never
    // enter the legacy buffer: callable-zone finals belong only to
    // their logical session's transcript.
  });
  return buffers;
}
