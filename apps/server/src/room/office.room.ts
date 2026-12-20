import { Client, Room } from "@colyseus/core";
import {
  ActivityStart,
  ActivityStop,
  AuthClaims,
  CallAdmit,
  CallEndConfirm,
  CallLeave,
  CHAT_HISTORY_MAX,
  CHAT_RATE_MAX,
  CHAT_RATE_WINDOW_S,
  CLIENT_MESSAGE,
  COUNTERS,
  ChatSend,
  ALL_SEATS,
  GoTo,
  HistoryRequest,
  TeleportAdmin,
  JoinOptions,
  LookSet,
  MOVE_RATE_PER_SECOND,
  MoveIntent,
  MoveTarget,
  OFFICE_WALK,
  PROTOCOL_VERSION,
  RECONNECT_SECONDS,
  SERVER_MESSAGE,
  StatusSet,
  TICK_DT,
  WORLD,
  advanceActivity,
  approachOf,
  homeDeskSeatIds,
  homeDeskTarget,
  inTheWay,
  isHomeDeskSeat,
  personKeyForDisplayName,
  riseOf,
  secondsOf,
  startActivity,
  stepPlayer,
  zoneAt,
  type Activity,
  type AuthClaims as AuthClaimsType,
  type AvatarLook,
  type ErrorCode,
  type GoToPlace,
  type MeetingInvite,
  type Moves,
  type Point,
  type SimPlayer,
  type Target,
} from "@office/shared";
import { DevAuth, UnauthorizedError, type AuthVerifier } from "../auth/verify.js";
import { InMemoryChatStore, type ChatStore } from "./chat.js";
import { FixedStep } from "./fixedStep.js";
import { InputQueue, type QueuedInput } from "./inputs.js";
import {
  TranscriptBuffer,
  registerCaptionHandlers,
  type ScopedCaptionInput,
  type ScopedCaptionOutcome,
} from "../calls/transcript.js";
import type { LiveTranscriptStore } from "../calls/liveTranscript.js";
import {
  CallEndAttemptRegistry,
  type CallEndAttemptHandle,
} from "../calls/endAttempt.js";
import {
  CallSessionRegistry,
  isCallSessionZone,
  type CallSession,
} from "../calls/session.js";
import {
  SessionTranscriptStore,
  type SessionTranscriptView,
} from "../calls/sessionTranscript.js";
import { NpcDirector } from "./npcs.js";
import { registerRoom, unregisterRoom } from "./rooms.js";
import { OfficeState, PlayerState } from "./schema.js";

/**
 * The office room (ARCHITECTURE.md 12.1, 12.2): one per workspace, server-authoritative
 * movement at a fixed 20 Hz tick. The tick is counted off the wall clock (`FixedStep`, polled
 * every `TICK_POLL_MS`) and each batch of ticks is followed by one patch, so the rate holds
 * where timers are coarse: a plain 50 ms interval fires every 62.5 ms on Windows.
 *
 * - Auth: `static onAuth` verifies the SDK's `client.auth.token` through an `AuthVerifier`
 *   (wiring sets `OfficeRoom.verifier`; until P3-B wires the Supabase verifier it defaults
 *   to `DevAuth`, which refuses production). `onJoin` validates `JoinOptions`, checks the
 *   protocol, and refuses a `workspaceId` that is not the token's.
 * - Movement: `move_intent` (held keys) and `move_target` (server-routed with `findPath`;
 *   unwalkable targets are rejected) are queued and applied one per tick, in order
 *   (`InputQueue`); while none is queued the held keys are re-applied. Every step runs the
 *   shared `stepPlayer`, so the client predicts the same moves. `seq` counts the client's
 *   ticks; `lastSeq` is the seq of the last input the tick applied.
 * - Activities: `activity_start` reserves a known, free desk seat or counter spot, walks
 *   the player to its approach point with the shared sim, then runs the shared
 *   `advanceActivity`. The synced `activity` appears on arrival, not while walking over.
 *   A movement message or `activity_stop` ends it by standing up first; leaving releases
 *   the reservation. One reservation set per room; P3-A adds the colleagues to it.
 * - Limits: every message is parsed (invalid ones get `invalid_message` and are ignored),
 *   movement messages are capped at 30/s and chat at 5 per 10 s per connection, and no
 *   message can set a position.
 * - Reconnect: `allowReconnection(RECONNECT_SECONDS)`; the player and their reservation
 *   survive the window.
 *
 * Needs from wiring (server.ts, owned by P1-C): `.filterBy(["workspaceId"])` on the
 * `define("office", ...)` line so matchmaking makes one room per workspace.
 */

/** How often the room checks whether a tick is due (the ticks themselves stay `TICK_DT`). */
const TICK_POLL_MS = 5;

/** A player's plain-movement state, as the shared sim steps it. */
type MoveState = SimPlayer;

type SessionRecord = {
  userId: string;
  name: string;
  /** Remaining waypoints of a `move_target` or an activity approach; the sim owns it. */
  route: Point[];
  /** Movement received and not yet applied, plus the held keys; a queued `activity_stop` is `stopRequested`. */
  inputs: InputQueue<MoveState>;
  /** Movement received mid-activity, applied once the player is free again. */
  queued: QueuedInput | null;
  stopRequested: boolean;
  /** Reserved target being walked to; the synced `activity` appears on arrival. */
  pendingTarget: Target | null;
  activity: Activity;
  heldTargetId: string | null;
  /** One-shot move lengths and the sit/stand step, at this player's height. */
  moves: Moves;
  moveHits: number[];
  chatHits: number[];
};

function movesFor(look: AvatarLook): Moves {
  return {
    sit_down: secondsOf("sit_down"),
    stand_up: secondsOf("stand_up"),
    interact: secondsOf("interact"),
    rise: riseOf(look),
  };
}

/**
 * The room's reservation set. Home desks are held for their owners whether present or not
 * (ARCHITECTURE.md 12.10), so `delete` never frees one: standing up, teleporting away and
 * a colleague's release all keep the owner's hold. Seeded in `onCreate`.
 */
function reservations(): Set<string> {
  const taken = new Set<string>();
  const remove = taken.delete.bind(taken);
  taken.delete = (id: string): boolean => (isHomeDeskSeat(id) ? false : remove(id));
  return taken;
}

/** A signed-in display name's home desk as an activity target, or null without one. */
function homeDeskOf(displayName: string): Target | null {
  const key = personKeyForDisplayName(displayName);
  return key ? homeDeskTarget(key) : null;
}

function targetById(targetId: string): Target | null {
  const seat = ALL_SEATS.find((s) => s.id === targetId);
  if (seat) return { kind: "seat", id: seat.id, seat };
  const spot = COUNTERS.find((s) => s.id === targetId);
  if (spot) return { kind: "counter", id: spot.id, spot };
  return null;
}

/** Sliding window: true when the hit fits, false when the bucket is full. */
function hit(bucket: number[], now: number, windowMs: number, max: number): boolean {
  while (bucket.length > 0 && bucket[0] <= now - windowMs) bucket.shift();
  if (bucket.length >= max) return false;
  bucket.push(now);
  return true;
}

export class OfficeRoom extends Room<{ state: OfficeState }> {
  /**
   * The token verifier. Wiring (and P3-B's Supabase verifier) assigns it; tests may too.
   * Until then `onAuth` falls back to `DevAuth`, which refuses production, and refuses
   * everything when `AUTH_MODE=supabase` without a wired verifier (fail closed).
   */
  static verifier: AuthVerifier | null = null;
  /**
   * Optional write-through chat persister (wiring assigns `deps.chat`). The room keeps its
   * own per-workspace memory store for history; every message is additionally handed here
   * so it reaches `chat_messages`. Null in tests and bare checkouts: chat just works live.
   */
  static chatPersist: ChatStore | null = null;
  /**
   * Optional durable live-transcript store (V2-3B.2; wiring assigns
   * `deps.liveTranscripts` when Postgres is configured). Null in tests
   * and bare checkouts: sessions/captions use the in-memory registry
   * and store exactly as before.
   */
  static liveTranscripts: LiveTranscriptStore | null = null;
  /**
   * Workspaces whose room keeps nothing durable: guest demos (user-flow step 4), whose
   * records live in memory and must never reach the database. Wiring assigns it.
   */
  static ephemeral: (workspaceId: string) => boolean = () => false;

  /** The durable transcript store, unless this room is a guest demo's. */
  private get durableTranscripts(): LiveTranscriptStore | null {
    return this.workspaceId !== null && OfficeRoom.ephemeral(this.workspaceId) ? null : OfficeRoom.liveTranscripts;
  }

  /** The chat write-through, unless this room is a guest demo's. */
  private get durableChat(): ChatStore | null {
    return this.workspaceId !== null && OfficeRoom.ephemeral(this.workspaceId) ? null : OfficeRoom.chatPersist;
  }

  private chat = new InMemoryChatStore();
  private captions = new TranscriptBuffer();
  /** Bounded per-logical-session transcripts for callable zones (V2-3B.2). */
  private readonly sessionTranscripts = new SessionTranscriptStore();
  /** Logical call sessions per callable zone (see calls/session.ts). */
  private readonly callSessions = new CallSessionRegistry(
    (zoneId) => this.captions.clear(zoneId),
    (zoneId) => this.sessionTranscriptText(zoneId),
    () => Date.now(),
    {
      store: this.sessionTranscripts,
      workspaceId: () => this.workspaceId ?? "",
    },
  );
  /** Explicit admissions (`zoneId:sessionId:userId:connectionId`); movement alone never adds. */
  private readonly admittedUsers = new Set<string>();
  /**
   * Admission keys whose client explicitly declared end-confirmation
   * capability at admission (`endConfirm: true`, V2-3B.3 completion).
   * Legacy support is decided from THIS declaration only — never from
   * silence. Mirrors every admittedUsers mutation below.
   */
  private readonly endConfirmCapable = new Set<string>();
  /** Participant confirmation attempts for live ends (V2-3B.3 completion). */
  private readonly endAttempts = new CallEndAttemptRegistry();
  /** Serializes durable session hydration so announcements stay ordered. */
  private sessionChain: Promise<void> = Promise.resolve();
  private readonly npcs = new NpcDirector();
  private readonly recs = new Map<string, SessionRecord>();
  /** Sessions that dropped and are waiting in their reconnection window, by session id. */
  private readonly dropped = new Map<string, ReturnType<Room["allowReconnection"]>>();
  /** Seat and counter-spot ids held in this room, players (and later colleagues) alike. */
  private readonly taken = reservations();
  private workspaceId: string | null = null;
  private chatSeq = 0;
  private readonly steps = new FixedStep(TICK_DT * 1000);
  private lastPoll = 0;
  private takenKey = "";

  /** Reservation ids held in this room. Test seam. */
  get reservations(): ReadonlySet<string> {
    return this.taken;
  }

  static override async onAuth(token: string, options: unknown): Promise<AuthClaimsType> {
    void options;
    try {
      const verifier = OfficeRoom.verifier ?? defaultVerifier();
      return AuthClaims.parse(await verifier.verify(token));
    } catch (err) {
      const message = err instanceof Error ? err.message : "bad token";
      throw new UnauthorizedError(
        message.startsWith("unauthorized") ? message : `unauthorized: ${message}`,
      );
    }
  }

  override onCreate(): void {
    this.setState(new OfficeState());
    this.chat = new InMemoryChatStore();
    // Home desks are held for their owners whether present or not (12.10): anyone else
    // gets `target_taken`, and the sit offer never shows them. Never freed; see `release`.
    for (const id of homeDeskSeatIds()) this.taken.add(id);
    // Patches go out right after the ticks (poll), one per batch, so every snapshot a client
    // sees is the state of the tick that set its lastSeq: TICK_HZ patches a second.
    this.patchRate = null;
    this.lastPoll = performance.now();
    this.setSimulationInterval(() => this.poll(), TICK_POLL_MS);
    this.onMessage(CLIENT_MESSAGE.moveIntent, (client, message) =>
      this.onMoveIntent(client, message),
    );
    this.onMessage(CLIENT_MESSAGE.moveTarget, (client, message) =>
      this.onMoveTarget(client, message),
    );
    this.onMessage(CLIENT_MESSAGE.activityStart, (client, message) =>
      this.onActivityStart(client, message),
    );
    this.onMessage(CLIENT_MESSAGE.activityStop, (client, message) =>
      this.onActivityStop(client, message),
    );
    this.onMessage(CLIENT_MESSAGE.chatSend, (client, message) => this.onChatSend(client, message));
    this.onMessage(CLIENT_MESSAGE.historyRequest, (client, message) =>
      this.onHistoryRequest(client, message),
    );
    this.onMessage(CLIENT_MESSAGE.teleportAdmin, (client, message) =>
      this.onTeleportAdmin(client, message),
    );
    this.onMessage(CLIENT_MESSAGE.statusSet, (client, message) =>
      this.onStatusSet(client, message),
    );
    this.onMessage(CLIENT_MESSAGE.lookSet, (client, message) => this.onLookSet(client, message));
    this.onMessage(CLIENT_MESSAGE.goTo, (client, message) => this.onGoTo(client, message));
    this.onMessage(CLIENT_MESSAGE.callAdmit, (client, message) => this.onCallAdmit(client, message));
    this.onMessage(CLIENT_MESSAGE.callLeave, (client, message) => this.onCallLeave(client, message));
    this.onMessage(CLIENT_MESSAGE.callEndConfirm, (client, message) => this.onCallEndConfirm(client, message));
    // Scoped captions (V2-3B.2 durable transcripts): the payload now
    // carries sessionId/segmentId/trackId/clientSeq, validated here
    // against the active session for the speaker's zone (identity from
    // the authenticated player record) before anything is stored or
    // broadcast. With Postgres wired, decisions commit through the
    // durable store; otherwise the in-memory registry/store decide.
    // Unscoped legacy sends in callable zones fail closed (no
    // broadcast, no storage); non-call zones keep legacy behaviour.
    // Dispatch after the durable commit revalidates the exact session
    // and the sender's current zone/identity (see transcript.ts).
    this.captions = registerCaptionHandlers(this, this.captions, {
      isCallableZone: (zoneId) => isCallSessionZone(zoneId),
      isBoundToSession: (zoneId, sessionId, userId, connectionId) =>
        this.isBoundToSession(zoneId, sessionId, userId, connectionId),
      isExactActiveSession: (zoneId, sessionId, userId) =>
        this.isExactActiveSession(zoneId, sessionId, userId),
      isScopedSenderCurrent: (input, clientSessionId) =>
        this.isScopedSenderCurrent(input, clientSessionId),
      onScopedCaption: (input) => this.handleScopedCaption(input),
    });
    this.npcs.sync(this.state, this.taken, []);
  }

  override onJoin(client: Client, options: unknown): void {
    const claims = AuthClaims.safeParse(client.auth);
    if (!claims.success) {
      throw new UnauthorizedError("unauthorized: missing auth");
    }
    const parsed = JoinOptions.safeParse(options);
    if (!parsed.success) {
      const fields = parsed.error.issues.map((issue) => issue.path.join(".")).join(",");
      throw new Error(`invalid_message: bad join options (${fields || "unknown"})`);
    }
    if (parsed.data.protocol !== PROTOCOL_VERSION) {
      throw new Error(`protocol_mismatch: expected ${PROTOCOL_VERSION}`);
    }
    if (parsed.data.workspaceId !== claims.data.workspaceId) {
      throw new Error("unauthorized: workspace mismatch");
    }
    if (this.workspaceId === null) {
      this.workspaceId = parsed.data.workspaceId;
      registerRoom(this.workspaceId, this);
    } else if (this.workspaceId !== parsed.data.workspaceId) {
      throw new Error("unauthorized: workspace mismatch");
    }
    this.releaseDropped(claims.data.userId);
    const at = this.freeSpawn();
    const player = new PlayerState();
    player.id = client.sessionId;
    player.userId = claims.data.userId;
    player.name = claims.data.name;
    Object.assign(player.look, parsed.data.look);
    player.x = at.x;
    player.z = at.z;
    player.facing = 0;
    player.pose = "stand";
    player.speed = 0;
    player.activity.kind = "";
    player.activity.targetId = "";
    player.status = "available";
    player.zoneId = zoneAt(at.x, at.z)?.id ?? "";
    player.lastSeq = 0;
    this.state.players.set(client.sessionId, player);
    this.recs.set(client.sessionId, {
      userId: claims.data.userId,
      name: claims.data.name,
      route: [],
      inputs: new InputQueue<MoveState>(),
      queued: null,
      stopRequested: false,
      pendingTarget: null,
      activity: { kind: "free" },
      heldTargetId: null,
      moves: movesFor(parsed.data.look),
      moveHits: [],
      chatHits: [],
    });
    // History is pulled via `history_request`, never pushed here: a join-time push
    // can arrive before the client registers its handler and gets dropped.
    this.syncNpcs();
  }

  override async onDrop(client: Client): Promise<void> {
    const reconnection = this.allowReconnection(client, RECONNECT_SECONDS);
    this.dropped.set(client.sessionId, reconnection);
    try {
      await reconnection;
    } catch {
      // The window expired, or the person joined again (`releaseDropped`); `onLeave`
      // removes the player.
    } finally {
      this.dropped.delete(client.sessionId);
    }
  }

  /**
   * A new join by someone whose earlier session is waiting in its reconnection window
   * replaces that session at once. A refreshed page cannot reconnect (its socket just closed),
   * so without this the old avatar stays for `RECONNECT_SECONDS` beside the new one.
   * Connected sessions are untouched, so two tabs of one person (or two people who picked the
   * same dev name) both stay.
   */
  private releaseDropped(userId: string): void {
    for (const [sessionId, reconnection] of this.dropped) {
      if (this.recs.get(sessionId)?.userId === userId) {
        this.dropped.delete(sessionId);
        // `false`, exactly as Colyseus' own window timeout rejects, so the same leave path runs.
        reconnection.reject(false);
      }
    }
  }

  override onLeave(client: Client): void {
    this.removePlayer(client.sessionId);
    this.syncNpcs();
  }

  override onDispose(): void {
    this.sessionTranscripts.releaseAll();
    this.admittedUsers.clear();
    this.endConfirmCapable.clear();
    this.endAttempts.clear();
    unregisterRoom(this.workspaceId, this);
  }

  // Logical call sessions (session lifecycle only): the token endpoint
  // issues the active id per zone, `POST /meetings` reads the buffered
  // finals and closes the session after a live save. Test seam alongside
  // `reservations` above.

  sessionIdForZone(zoneId: string): string {
    if (this.durableTranscripts) {
      // Durable mode: the session id is resolved asynchronously by the
      // token endpoint / zone-enter hydration and mirrored here.
      // Never mint a divergent in-memory id the durable store lacks.
      return this.callSessions.activeSession(zoneId)?.id ?? "";
    }
    return this.callSessions.ensure(zoneId).id;
  }

  /**
   * Begin (or join) the participant-confirmation attempt for a live
   * end (V2-3B.3 completion). Snapshots the connections admitted to
   * this exact session in this zone RIGHT NOW and sends each a scoped
   * `call_end_request`. Null when nobody admitted is present to ask —
   * the caller falls back to the legacy stability drain. Simultaneous
   * end posts join the same attempt (one request round, one outcome).
   */
  beginCallEndAttempt(
    zoneId: string,
    sessionId: string,
    waitMs: number,
  ): CallEndAttemptHandle | null {
    const prefix = `${zoneId}:${sessionId}:`;
    const capable = new Map<string, string>();
    let hasLegacy = false;
    for (const key of this.admittedUsers) {
      if (!key.startsWith(prefix)) continue;
      const connectionId = key.slice(key.lastIndexOf(":") + 1);
      const player = this.state.players.get(connectionId);
      if (!player || player.zoneId !== zoneId) continue;
      // No connected-check: an admitted connection whose socket dropped
      // (reconnect window) stays in the snapshot and can only resolve
      // as missing — never silently exempt from confirmation.
      if (this.endConfirmCapable.has(key)) {
        capable.set(connectionId, player.userId ?? connectionId);
      } else {
        hasLegacy = true;
      }
    }
    // No capable admitted connection (nobody admitted, last-out after
    // leaving, or every admitted client explicitly legacy): no attempt
    // starts here — the caller uses the legacy stability path. This is
    // decided from the admission declarations, never from silence.
    if (capable.size === 0) return null;
    const handle = this.endAttempts.begin({
      zoneId,
      sessionId,
      snapshot: capable,
      waitMs,
      sendRequest: (connectionId, message) => {
        const client = [...this.clients].find((c) => c.sessionId === connectionId);
        client?.send(SERVER_MESSAGE.callEndRequest, message);
      },
    });
    if (!handle) return null;
    return { ...handle, snapshotSize: capable.size, hasLegacy };
  }

  /**
   * One participant's end-confirmation reply. The sender must still be
   * the same authenticated player in the named zone; the registry
   * then requires snapshot membership + matching attempt. Anything
   * else is ignored (never counts toward readiness).
   */
  private onCallEndConfirm(client: Client, message: unknown): void {
    const parsed = CallEndConfirm.safeParse(message);
    if (!parsed.success) {
      this.fail(client, "invalid_message", "bad call_end_confirm");
      return;
    }
    const player = this.state.players.get(client.sessionId);
    if (!player || player.zoneId !== parsed.data.zoneId) return;
    this.endAttempts.confirm(client.sessionId, parsed.data);
  }

  /** Announce session state to the zone's clients (optionally one client). */
  announceCallSession(
    zoneId: string,
    sessionId: string,
    state: "active" | "drained" | "closed",
    onlyClientSessionId?: string,
  ): void {
    for (const client of this.clients) {
      if (onlyClientSessionId !== undefined && client.sessionId !== onlyClientSessionId) continue;
      if (onlyClientSessionId === undefined) {
        const player = this.state.players.get(client.sessionId);
        if (player?.zoneId !== zoneId) continue;
      }
      client.send(SERVER_MESSAGE.callSession, { zoneId, sessionId, state });
    }
  }

  private admissionKey(
    zoneId: string,
    sessionId: string,
    userId: string,
    connectionId: string,
  ): string {
    return `${zoneId}:${sessionId}:${userId}:${connectionId}`;
  }

  /**
   * Currently admitted to this exact session on this exact connection.
   * Participant history alone (saved-record reads) is not delivery.
   */
  private isBoundToSession(
    zoneId: string,
    sessionId: string,
    userId: string,
    connectionId: string,
  ): boolean {
    return this.admittedUsers.has(this.admissionKey(zoneId, sessionId, userId, connectionId));
  }

  private revokeAdmissionsForConnection(connectionId: string, zoneId?: string): void {
    for (const key of [...this.admittedUsers]) {
      if (!key.endsWith(`:${connectionId}`)) continue;
      if (zoneId !== undefined && !key.startsWith(`${zoneId}:`)) continue;
      this.admittedUsers.delete(key);
      this.endConfirmCapable.delete(key);
    }
  }

  private revokeAdmissionsForSession(zoneId: string, sessionId: string): void {
    for (const key of [...this.admittedUsers]) {
      if (!key.startsWith(`${zoneId}:${sessionId}:`)) continue;
      this.admittedUsers.delete(key);
      this.endConfirmCapable.delete(key);
    }
  }

  /** The named session is still the exact active one for the zone. */
  private async isExactActiveSession(
    zoneId: string,
    sessionId: string,
    userId: string,
  ): Promise<boolean> {
    const durable = this.durableTranscripts;
    if (durable) {
      try {
        const info = await durable.resolveActiveSession(
          { userId, name: userId, workspaceId: this.workspaceId ?? "" },
          zoneId,
        );
        return info?.sessionId === sessionId;
      } catch {
        return false;
      }
    }
    return this.callSessions.activeSession(zoneId)?.id === sessionId;
  }

  /**
   * The sending connection is still the same authenticated player in
   * the immutable input zone, and the input session is still exact
   * active — at storage-gate and dispatch time alike.
   */
  private async isScopedSenderCurrent(
    input: ScopedCaptionInput,
    clientSessionId: string,
  ): Promise<boolean> {
    const player = this.state.players.get(clientSessionId);
    if (!player) return false;
    if (player.zoneId !== input.zoneId) return false;
    if ((player.userId ?? clientSessionId) !== input.userId) return false;
    if (!this.isBoundToSession(input.zoneId, input.sessionId, input.userId, clientSessionId)) {
      return false;
    }
    return this.isExactActiveSession(input.zoneId, input.sessionId, input.userId);
  }

  /**
   * Explicit call admission from this connection (Join click,
   * listen-only included). Binds participant history and grants live
   * delivery/caption acceptance to this connection only. Movement,
   * session knowledge, or a first caption never substitutes.
   */
  private onCallAdmit(client: Client, message: unknown): void {
    const parsed = CallAdmit.safeParse(message);
    if (!parsed.success) {
      this.fail(client, "invalid_message", "bad call_admit");
      return;
    }
    const player = this.state.players.get(client.sessionId);
    if (!player || player.zoneId !== parsed.data.zoneId) {
      this.fail(client, "unauthorized", "call admission refused");
      return;
    }
    const claims = {
      userId: player.userId ?? client.sessionId,
      name: player.name,
      workspaceId: this.workspaceId ?? "",
    };
    const { zoneId, sessionId } = parsed.data;
    const connectionId = client.sessionId;
    this.sessionChain = this.sessionChain
      .then(async () => {
        const durable = this.durableTranscripts;
        if (durable) {
          const result = await durable.admit(claims, { zoneId, sessionId, connectionId });
          if (!result.ok) {
            this.fail(client, "unauthorized", "call admission refused");
            return;
          }
          this.callSessions.adopt({ id: sessionId, zoneId, state: "active" });
        } else {
          const session = this.callSessions.activeSession(zoneId);
          if (!session || session.id !== sessionId) {
            this.fail(client, "unauthorized", "call admission refused");
            return;
          }
          this.sessionTranscripts.bindParticipant(
            { workspaceId: this.workspaceId ?? "", zoneId, sessionId },
            { userId: claims.userId, name: claims.name },
          );
        }
        // Re-check the connection is still this player in this zone.
        const current = this.state.players.get(connectionId);
        if (!current || current.zoneId !== zoneId) return;
        const admissionKey = this.admissionKey(zoneId, sessionId, claims.userId, connectionId);
        this.admittedUsers.add(admissionKey);
        if (parsed.data.endConfirm === true) this.endConfirmCapable.add(admissionKey);
        this.announceCallSession(zoneId, sessionId, "active", connectionId);
      })
      .catch(() => undefined);
  }

  /** Leave the call from this connection (history kept, delivery stops). */
  private onCallLeave(client: Client, message: unknown): void {
    const parsed = CallLeave.safeParse(message);
    if (!parsed.success) {
      this.fail(client, "invalid_message", "bad call_leave");
      return;
    }
    const player = this.state.players.get(client.sessionId);
    const claims = {
      userId: player?.userId ?? client.sessionId,
      name: player?.name ?? "",
      workspaceId: this.workspaceId ?? "",
    };
    const { zoneId, sessionId } = parsed.data;
    const connectionId = client.sessionId;
    const admissionKey = this.admissionKey(zoneId, sessionId, claims.userId, connectionId);
    this.admittedUsers.delete(admissionKey);
    this.endConfirmCapable.delete(admissionKey);
    const durable = this.durableTranscripts;
    if (durable) {
      this.sessionChain = this.sessionChain
        .then(async () => {
          await durable.revokeAdmission(claims, { zoneId, sessionId, connectionId });
        })
        .catch(() => undefined);
    }
  }

  private async handleScopedCaption(input: ScopedCaptionInput): Promise<ScopedCaptionOutcome> {
    const claims = {
      userId: input.userId,
      name: input.name,
      workspaceId: this.workspaceId ?? "",
    };
    const durable = this.durableTranscripts;
    if (durable) {
      let outcome: ScopedCaptionOutcome;
      if (input.final) {
        outcome = await durable.appendFinal(claims, {
          zoneId: input.zoneId,
          sessionId: input.sessionId,
          segmentId: input.segmentId,
          trackId: input.trackId,
          clientSeq: input.clientSeq,
          text: input.text,
          clientTs: input.clientTs,
          ...(input.startMs !== undefined ? { startMs: input.startMs } : {}),
          ...(input.endMs !== undefined ? { endMs: input.endMs } : {}),
        }, input.serverTs);
      } else {
        const bound = await durable.bindTrack(claims, {
          zoneId: input.zoneId,
          sessionId: input.sessionId,
          trackId: input.trackId,
        }, input.serverTs);
        outcome = bound.ok
          ? { accepted: true, status: "stored" }
          : {
              accepted: false,
              status: bound.reason === "track_conflict" ? "conflict" : "rejected",
              reason: bound.reason,
            };
      }
      // Admission is granted only by onCallAdmit — a committed caption
      // never binds or admits its sender.
      return outcome;
    }
    const session = this.callSessions.activeSession(input.zoneId);
    if (!session || session.id !== input.sessionId) {
      return { accepted: false, status: "rejected", reason: "stale_session" };
    }
    const scope = {
      workspaceId: this.workspaceId ?? "",
      zoneId: input.zoneId,
      sessionId: session.id,
    };
    // Participant history comes only from explicit admission (token or
    // call_admit) — never from a first caption, however well-formed.
    if (!this.sessionTranscripts.isParticipant(scope, input.userId)) {
      return { accepted: false, status: "rejected", reason: "not_participant" };
    }
    if (!input.final) {
      if (this.sessionTranscripts.view(scope) === undefined) {
        this.sessionTranscripts.begin(scope);
      }
      const bound = this.sessionTranscripts.bindParticipant(scope, {
        userId: input.userId,
        name: input.name,
        trackId: input.trackId,
      });
      return bound.ok
        ? { accepted: true, status: "stored" }
        : { accepted: false, status: "conflict", reason: bound.reason };
    }
    if (this.sessionTranscripts.view(scope) === undefined) {
      this.sessionTranscripts.begin(scope);
    }
    const outcome = this.sessionTranscripts.appendScoped(scope, {
      userId: input.userId,
      name: input.name,
      text: input.text,
      clientTs: input.clientTs,
      segmentId: input.segmentId,
      trackId: input.trackId,
      clientSeq: input.clientSeq,
      ...(input.startMs !== undefined ? { startMs: input.startMs } : {}),
      ...(input.endMs !== undefined ? { endMs: input.endMs } : {}),
    }, input.serverTs);
    const view = this.sessionTranscripts.view(scope);
    switch (outcome.result) {
      case "appended":
        return {
          accepted: true,
          status: "stored",
          serverSeq: outcome.segment?.serverSeq,
          gap: (view?.gapCount ?? 0) > 0,
          incomplete: view?.incomplete,
        };
      case "duplicate":
        return { accepted: true, status: "duplicate", serverSeq: outcome.segment?.serverSeq };
      case "overflow":
        return {
          accepted: false,
          status: "overflow",
          incomplete: true,
          keptSegments: view?.segmentCount ?? 0,
          overflowSegments: view?.overflowCount ?? 0,
        };
      case "conflict":
        return { accepted: false, status: "conflict", reason: outcome.reason };
      default:
        return { accepted: false, status: "rejected", reason: outcome.result };
    }
  }

  callSession(zoneId: string): CallSession | undefined {
    return this.callSessions.current(zoneId);
  }

  callTranscript(zoneId: string): string {
    return this.sessionTranscriptText(zoneId);
  }

  /**
   * The kept transcript view of one logical session (V2-3B.2), scoped to
   * this room's workspace. Test seam alongside `reservations`.
   */
  callSessionView(zoneId: string, sessionId: string): SessionTranscriptView | undefined {
    return this.sessionTranscripts.view({
      workspaceId: this.workspaceId ?? "",
      zoneId,
      sessionId,
    });
  }

  /** Active-session transcript for callable zones; legacy buffer elsewhere. */
  private sessionTranscriptText(zoneId: string): string {
    if (!isCallSessionZone(zoneId)) return this.captions.transcript(zoneId);
    const session = this.callSessions.activeSession(zoneId);
    if (!session) return "";
    return (
      this.sessionTranscripts.view({
        workspaceId: this.workspaceId ?? "",
        zoneId,
        sessionId: session.id,
      })?.transcript ?? ""
    );
  }

  callSessionForKey(
    zoneId: string,
    sessionId: string,
  ): { session: CallSession; transcript: string } | undefined {
    return this.callSessions.lookupWithTranscript(zoneId, sessionId);
  }

  closeCallSession(zoneId: string, sessionId: string): boolean {
    const closed = this.callSessions.close(zoneId, sessionId);
    if (closed) {
      this.revokeAdmissionsForSession(zoneId, sessionId);
      const durable = this.durableTranscripts;
      if (durable && this.workspaceId !== null) {
        this.sessionChain = this.sessionChain
          .then(async () => {
            await durable.revokeSessionAdmissions(this.workspaceId ?? "", sessionId);
          })
          .catch(() => undefined);
      }
      // Remaining clients must stop capture for the closed session now.
      this.announceCallSession(zoneId, sessionId, "closed");
    }
    return closed;
  }

  /**
   * A callable zone gained an occupant. Movement alone grants nothing:
   * no participant binding, no admission, no delivery. Durable mode
   * only resolves/mints the session id to announce it (knowledge of
   * the id is not a grant — admission requires call_admit);
   * in-memory mode mints/announces likewise without binding.
   */
  private onCallZoneEntered(
    zoneId: string,
    entrant?: { clientSessionId: string; userId: string; name: string },
  ): void {
    if (!isCallSessionZone(zoneId)) return;
    const durable = this.durableTranscripts;
    if (durable && entrant && this.workspaceId !== null) {
      const claims = {
        userId: entrant.userId,
        name: entrant.name,
        workspaceId: this.workspaceId,
      };
      const clientSessionId = entrant.clientSessionId;
      this.sessionChain = this.sessionChain
        .then(async () => {
          try {
            const info = await durable.ensureSession(claims, zoneId, { admitParticipant: false });
            this.callSessions.adopt({ id: info.sessionId, zoneId, state: "active" });
            this.announceCallSession(zoneId, info.sessionId, "active", clientSessionId);
          } catch {
            // Hydration failure (e.g. membership lost): captions for this
            // session will be rejected by the store checks; never log text.
          }
        })
        .catch(() => undefined);
      return;
    }
    const wasActive = this.callSessions.activeSession(zoneId) !== undefined;
    const session = this.callSessions.ensure(zoneId);
    this.announceCallSession(
      zoneId,
      session.id,
      "active",
      wasActive ? entrant?.clientSessionId : undefined,
    );
  }

  /**
   * A player left a callable zone (or the office): their admission for
   * that zone ends immediately, whether or not anyone remains.
   * Rotation/drain then apply only when the zone actually emptied.
   */
  private onCallZoneLeft(
    zoneId: string,
    leaver?: { userId: string; name: string; clientSessionId?: string },
  ): void {
    if (!isCallSessionZone(zoneId)) return;
    if (leaver?.clientSessionId) {
      this.revokeAdmissionsForConnection(leaver.clientSessionId, zoneId);
      const durable = this.durableTranscripts;
      if (durable && this.workspaceId !== null) {
        const wsId = this.workspaceId;
        const userId = leaver.userId;
        const connId = leaver.clientSessionId;
        this.sessionChain = this.sessionChain
          .then(async () => {
            await durable.revokeAdmissionsForConnection(wsId, userId, connId);
          })
          .catch(() => undefined);
      }
    }
    for (const player of this.state.players.values()) {
      if (player.zoneId === zoneId) return;
    }
    const session = this.callSessions.activeSession(zoneId);
    this.callSessions.rotate(zoneId);
    this.revokeAdmissionsForSession(zoneId, session?.id ?? "");
    const durable = this.durableTranscripts;
    if (durable && session && leaver && this.workspaceId !== null) {
      const claims = {
        userId: leaver.userId,
        name: leaver.name,
        workspaceId: this.workspaceId,
      };
      const sessionId = session.id;
      this.sessionChain = this.sessionChain
        .then(async () => {
          try {
            await durable.drainSession(claims, zoneId, sessionId);
          } catch {
            // Drain is best-effort here; expiry sweeps clean up regardless.
          }
        })
        .catch(() => undefined);
    }
  }

  /**
   * P6-0 slot for P6-B: deliver a `meeting_invite` to the connected sessions of these
   * users (matched by user id, so every tab of an invitee hears it). Called through
   * `bus.meetingInvite` after a booking is created; offline invitees see the open
   * booking in the panel when they join.
   */
  sendMeetingInvite(userIds: readonly string[], payload: MeetingInvite): void {
    const wanted = new Set(userIds);
    for (const client of this.clients) {
      const player = this.state.players.get(client.sessionId);
      if (player && wanted.has(player.userId)) {
        client.send(SERVER_MESSAGE.meetingInvite, payload);
      }
    }
  }

  // Messages. Every payload is parsed; anything invalid gets `invalid_message` and is
  // ignored. Movement messages share one 30/s bucket per connection.

  private onMoveIntent(client: Client, message: unknown): void {
    const rec = this.recs.get(client.sessionId);
    if (!rec) return;
    const parsed = MoveIntent.safeParse(message);
    if (!parsed.success) {
      this.fail(client, "invalid_message", "bad move_intent");
      return;
    }
    if (!this.checkMoveRate(client, rec)) return;
    this.cancelApproach(rec);
    rec.inputs.push({
      input: { kind: "intent", dx: parsed.data.dx, dz: parsed.data.dz, run: parsed.data.run },
      seq: parsed.data.seq,
    });
  }

  private onMoveTarget(client: Client, message: unknown): void {
    const rec = this.recs.get(client.sessionId);
    const player = this.state.players.get(client.sessionId);
    if (!rec || !player) return;
    const parsed = MoveTarget.safeParse(message);
    if (!parsed.success) {
      this.fail(client, "invalid_message", "bad move_target");
      return;
    }
    if (!this.checkMoveRate(client, rec)) return;
    if (!OFFICE_WALK.isWalkable(parsed.data.x, parsed.data.z)) {
      this.fail(client, "unwalkable", "target is not walkable");
      return;
    }
    const route = OFFICE_WALK.findPath(
      { x: player.x, z: player.z },
      { x: parsed.data.x, z: parsed.data.z },
    );
    if (route.length === 0) {
      this.fail(client, "unwalkable", "target cannot be reached");
      return;
    }
    this.cancelApproach(rec);
    rec.inputs.push({
      input: { kind: "target", x: parsed.data.x, z: parsed.data.z },
      seq: parsed.data.seq,
    });
  }

  private onActivityStart(client: Client, message: unknown): void {
    const rec = this.recs.get(client.sessionId);
    const player = this.state.players.get(client.sessionId);
    if (!rec || !player) return;
    const parsed = ActivityStart.safeParse(message);
    if (!parsed.success) {
      this.fail(client, "invalid_message", "bad activity_start");
      return;
    }
    if (!this.checkMoveRate(client, rec)) return;
    const target = targetById(parsed.data.targetId);
    if (!target) {
      this.fail(client, "invalid_message", "unknown activity target");
      return;
    }
    // Your own home desk reads as taken (it is held for you): you may still sit at it.
    const ownHome = homeDeskOf(player.name);
    if (this.taken.has(target.id) && target.id !== ownHome?.id) {
      this.fail(client, "target_taken", "target is taken");
      return;
    }
    this.endActivity(rec, player);
    const route = OFFICE_WALK.findPath({ x: player.x, z: player.z }, approachOf(target));
    if (route.length === 0) {
      this.fail(client, "unwalkable", "target cannot be reached");
      return;
    }
    this.taken.add(target.id);
    rec.heldTargetId = target.id;
    rec.route = route;
    rec.inputs.clear();
    rec.queued = null;
    rec.stopRequested = false;
    rec.pendingTarget = target;
    player.lastSeq = parsed.data.seq;
  }

  private onActivityStop(client: Client, message: unknown): void {
    const rec = this.recs.get(client.sessionId);
    const player = this.state.players.get(client.sessionId);
    if (!rec || !player) return;
    const parsed = ActivityStop.safeParse(message);
    if (!parsed.success) {
      this.fail(client, "invalid_message", "bad activity_stop");
      return;
    }
    player.lastSeq = parsed.data.seq;
    if (rec.pendingTarget) {
      this.cancelApproach(rec);
    } else if (rec.activity.kind !== "free") {
      rec.stopRequested = true;
    }
  }

  private onChatSend(client: Client, message: unknown): void {
    const rec = this.recs.get(client.sessionId);
    if (!rec) return;
    const parsed = ChatSend.safeParse(message);
    if (!parsed.success) {
      this.fail(client, "invalid_message", "bad chat_send");
      return;
    }
    if (!hit(rec.chatHits, Date.now(), CHAT_RATE_WINDOW_S * 1000, CHAT_RATE_MAX)) {
      this.fail(client, "rate_limited", "too many chat messages");
      return;
    }
    this.chatSeq += 1;
    const chat = {
      id: `${client.sessionId}:${this.chatSeq}`,
      userId: rec.userId,
      name: rec.name,
      text: parsed.data.text,
      ts: Date.now(),
    };
    this.chat.add(chat);
    this.durableChat?.add(chat);
    this.broadcast(SERVER_MESSAGE.chat, chat);
  }

  private onHistoryRequest(client: Client, message: unknown): void {
    const rec = this.recs.get(client.sessionId);
    if (!rec) return;
    const parsed = HistoryRequest.safeParse(message);
    if (!parsed.success) {
      this.fail(client, "invalid_message", "bad history_request");
      return;
    }
    client.send(SERVER_MESSAGE.chatHistory, { messages: this.chat.recent(CHAT_HISTORY_MAX) });
  }

  private onTeleportAdmin(client: Client, message: unknown): void {
    const player = this.state.players.get(client.sessionId);
    const rec = this.recs.get(client.sessionId);
    if (!player || !rec) return;
    if (process.env.NODE_ENV === "production") {
      this.fail(client, "invalid_message", "teleport is dev-only");
      return;
    }
    const parsed = TeleportAdmin.safeParse(message);
    if (!parsed.success) {
      this.fail(client, "invalid_message", "bad teleport_admin");
      return;
    }
    if (!OFFICE_WALK.isWalkable(parsed.data.x, parsed.data.z)) {
      this.fail(client, "unwalkable", "target is not walkable");
      return;
    }
    if (rec.heldTargetId) {
      this.taken.delete(rec.heldTargetId);
      rec.heldTargetId = null;
    }
    this.cancelApproach(rec);
    rec.inputs.clear(); // the client resets its prediction to standing here too
    rec.queued = null;
    rec.pendingTarget = null;
    rec.stopRequested = false;
    rec.activity = { kind: "free" };
    player.x = parsed.data.x;
    player.z = parsed.data.z;
    player.pose = "stand";
    player.speed = 0;
  }

  /**
   * Phase 6 (12.10): status decides where a person is. `desk` walks to the home desk
   * (sit, type, status `working`); `break` walks to the nearest free counter spot
   * (make a drink, then stand until the next action, status `on_break`). A player with
   * no home desk gets the status only, and `error no_home_desk`.
   *
   * NOTE (P6-0): `netSend.goTo` carries a module-level seq, not the predictor's, so this
   * handler never writes `lastSeq`: reconciliation keys off the predictor's own seqs.
   */
  private onGoTo(client: Client, message: unknown): void {
    const rec = this.recs.get(client.sessionId);
    const player = this.state.players.get(client.sessionId);
    if (!rec || !player) return;
    const parsed = GoTo.safeParse(message);
    if (!parsed.success) {
      this.fail(client, "invalid_message", "bad go_to");
      return;
    }
    if (!this.checkMoveRate(client, rec)) return;
    const place: GoToPlace = parsed.data.place;
    if (place === "desk") {
      player.status = "working";
      const target = homeDeskOf(player.name);
      if (!target) {
        this.fail(client, "no_home_desk", "you have no home desk");
        return;
      }
      this.walkToTarget(client, rec, player, target);
      return;
    }
    player.status = "on_break";
    const spot = COUNTERS.filter((s) => !this.taken.has(s.id)).sort(
      (a, b) =>
        Math.hypot(a.x - player.x, a.z - player.z) - Math.hypot(b.x - player.x, b.z - player.z),
    )[0];
    if (!spot) {
      this.fail(client, "target_taken", "no free counter spot");
      return;
    }
    this.walkToTarget(client, rec, player, { kind: "counter", id: spot.id, spot });
  }

  /** End any activity and walk the approach to `target`, holding it (the trip behind
   * `go_to`; `activity_start` keeps its inline copy, which also reports `lastSeq`). False when unreachable. */
  private walkToTarget(
    client: Client,
    rec: SessionRecord,
    player: PlayerState,
    target: Target,
  ): boolean {
    this.endActivity(rec, player);
    const route = OFFICE_WALK.findPath({ x: player.x, z: player.z }, approachOf(target));
    if (route.length === 0) {
      this.fail(client, "unwalkable", "target cannot be reached");
      return false;
    }
    this.taken.add(target.id);
    rec.heldTargetId = target.id;
    rec.route = route;
    rec.inputs.clear();
    rec.queued = null;
    rec.stopRequested = false;
    rec.pendingTarget = target;
    return true;
  }

  private onStatusSet(client: Client, message: unknown): void {
    const player = this.state.players.get(client.sessionId);
    if (!player) return;
    const parsed = StatusSet.safeParse(message);
    if (!parsed.success) {
      this.fail(client, "invalid_message", "bad status_set");
      return;
    }
    player.status = parsed.data.status;
  }

  private onLookSet(client: Client, message: unknown): void {
    const rec = this.recs.get(client.sessionId);
    const player = this.state.players.get(client.sessionId);
    if (!rec || !player) return;
    const parsed = LookSet.safeParse(message);
    if (!parsed.success) {
      this.fail(client, "invalid_message", "bad look_set");
      return;
    }
    Object.assign(player.look, parsed.data.look);
    rec.moves = movesFor(parsed.data.look);
  }

  // The fixed tick. Input handlers only stash; this is the one place that moves players.

  /** Run the ticks the wall clock says are due, then send their patch. */
  private poll(): void {
    const now = performance.now();
    const due = this.steps.advance(now - this.lastPoll);
    this.lastPoll = now;
    for (let i = 0; i < due; i += 1) this.tick();
    if (due > 0) {
      this.syncTaken();
      this.broadcastPatch();
    }
  }

  /** Mirror the reservations into the synced state when they changed (OfficeState.taken). */
  private syncTaken(): void {
    const ids = [...this.taken].sort();
    const key = ids.join("|");
    if (key === this.takenKey) return;
    this.takenKey = key;
    this.state.taken.clear();
    this.state.taken.push(...ids);
  }

  private tick(): void {
    for (const [sessionId, player] of this.state.players.entries()) {
      const rec = this.recs.get(sessionId);
      if (!rec) continue;
      try {
        if (rec.pendingTarget || rec.activity.kind !== "free") {
          this.tickActivity(player, rec, this.othersThan(sessionId));
        } else {
          this.tickMovement(player, rec, this.othersThan(sessionId));
        }
        this.checkZone(player, rec);
      } catch (err) {
        // One bad player must not stop the room; the message carries no secrets.
        console.warn(`[room] tick failed for ${sessionId}: ${err instanceof Error ? err.message : err}`);
      }
    }
    this.npcs.tick(this.state, this.taken, TICK_DT);
  }

  /** The spawned colleagues exclude whoever is signed in; respawns on leave. */
  private syncNpcs(): void {
    const names = [...this.state.players.values()].map((player) => player.name);
    this.npcs.sync(this.state, this.taken, names);
  }

  /** Everyone else in the way, players and colleagues, for `keepApart` (ARCHITECTURE 12.1). */
  private othersThan(sessionId: string): Point[] {
    const others: Point[] = [];
    for (const [id, p] of this.state.players.entries()) {
      if (id !== sessionId && inTheWay(p.pose)) others.push({ x: p.x, z: p.z });
    }
    for (const n of this.state.npcs.values()) if (inTheWay(n.pose)) others.push({ x: n.x, z: n.z });
    return others;
  }

  private tickMovement(player: PlayerState, rec: SessionRecord, others: readonly Point[]): void {
    const sim: MoveState = {
      x: player.x,
      z: player.z,
      facing: player.facing,
      pose: toSimPose(player.pose),
      speed: player.speed,
      route: rec.route,
    };
    const move = rec.inputs.next({ ...sim, route: [...sim.route] });
    if (move.kind === "ack") {
      // This input's step was taken while it was late (InputQueue): count it, do not repeat it.
      player.lastSeq = move.seq;
      return;
    }
    if (move.kind === "apply") {
      // Held-key steps the client never took (its next input was not those keys) are undone.
      if (move.restore) Object.assign(sim, move.restore, { route: [...move.restore.route] });
      stepPlayer(sim, move.input, TICK_DT, OFFICE_WALK, others);
      player.lastSeq = move.seq;
    } else {
      stepPlayer(sim, move.kind === "hold" ? move.input : null, TICK_DT, OFFICE_WALK, others);
    }
    player.x = sim.x;
    player.z = sim.z;
    player.facing = sim.facing;
    player.pose = sim.pose;
    player.speed = sim.speed;
    rec.route = sim.route;
  }

  private tickActivity(player: PlayerState, rec: SessionRecord, others: readonly Point[]): void {
    const pending = rec.pendingTarget;
    if (pending) {
      // Walk the approach with the shared sim; the activity starts on arrival.
      const sim = {
        x: player.x,
        z: player.z,
        facing: player.facing,
        pose: toSimPose(player.pose),
        speed: player.speed,
        route: rec.route,
      };
      stepPlayer(sim, null, TICK_DT, OFFICE_WALK, others);
      player.x = sim.x;
      player.z = sim.z;
      player.facing = sim.facing;
      player.pose = sim.pose;
      player.speed = sim.speed;
      rec.route = sim.route;
      if (rec.route.length === 0) {
        rec.pendingTarget = null;
        rec.activity = startActivity(pending);
        player.activity.kind = pending.kind;
        player.activity.targetId = pending.id;
      }
      return;
    }
    const fresh = rec.inputs.takeLatest();
    if (fresh) {
      // Movement mid-activity stands the player up first; the newest input applies once free.
      rec.queued = fresh;
    }
    const body = { x: player.x, z: player.z, facing: player.facing };
    const res = advanceActivity(
      rec.activity,
      body,
      TICK_DT,
      rec.queued !== null || rec.stopRequested,
      rec.moves,
    );
    player.x = body.x;
    player.z = body.z;
    player.facing = body.facing;
    player.pose = res.pose ?? "stand";
    player.speed = res.speed;
    rec.activity = res.activity;
    if (res.activity.kind === "free") {
      this.release(rec);
      player.activity.kind = "";
      player.activity.targetId = "";
      rec.stopRequested = false;
      // The stashed movement applies on the next tick, now that the player is free.
      if (rec.queued) rec.inputs.push(rec.queued);
      rec.queued = null;
    }
  }

  private checkZone(player: PlayerState, rec: SessionRecord): void {
    const next = zoneAt(player.x, player.z)?.id ?? "";
    if (next === player.zoneId) return;
    const prev = player.zoneId;
    player.zoneId = next;
    if (prev !== "") {
      this.broadcast(SERVER_MESSAGE.zoneEvent, { userId: rec.userId, zoneId: prev, kind: "leave" });
      this.onCallZoneLeft(prev, {
        userId: rec.userId,
        name: rec.name,
        clientSessionId: player.id,
      });
    }
    if (next !== "") {
      this.broadcast(SERVER_MESSAGE.zoneEvent, { userId: rec.userId, zoneId: next, kind: "enter" });
      this.onCallZoneEntered(next, {
        clientSessionId: player.id,
        userId: rec.userId,
        name: rec.name,
      });
    }
  }

  private fail(client: Client, code: ErrorCode, message: string): void {
    client.send(SERVER_MESSAGE.error, { code, message });
  }

  private checkMoveRate(client: Client, rec: SessionRecord): boolean {
    if (hit(rec.moveHits, Date.now(), 1000, MOVE_RATE_PER_SECOND)) return true;
    this.fail(client, "rate_limited", "too many movement messages");
    return false;
  }

  /** Walkable spawn, or the nearest walkable point no other player stands on. */
  private freeSpawn(): Point {
    const spawn = { x: WORLD.spawn.x, z: WORLD.spawn.z };
    const occupied = (p: Point): boolean => {
      for (const player of this.state.players.values()) {
        if (Math.hypot(player.x - p.x, player.z - p.z) < 0.6) return true;
      }
      return false;
    };
    if (OFFICE_WALK.isWalkable(spawn.x, spawn.z) && !occupied(spawn)) return spawn;
    for (let ring = 1; ring <= 10; ring += 1) {
      const r = ring * 0.5;
      const steps = ring * 8;
      for (let k = 0; k < steps; k += 1) {
        const a = (k / steps) * Math.PI * 2;
        const p = { x: spawn.x + Math.cos(a) * r, z: spawn.z + Math.sin(a) * r };
        if (OFFICE_WALK.isWalkable(p.x, p.z) && !occupied(p)) return p;
      }
    }
    return OFFICE_WALK.nearestWalkable(spawn, 6) ?? spawn;
  }

  /** Stop walking to a reserved target and free it (a movement message cancels the trip). */
  private cancelApproach(rec: SessionRecord): void {
    if (rec.pendingTarget) {
      rec.pendingTarget = null;
      rec.route = [];
      this.release(rec);
    }
  }

  /**
   * End any current activity at once, freeing its reservation. Only a new `activity_start`
   * replaces an activity this way; movement and `activity_stop` stand up through the tick.
   */
  private endActivity(rec: SessionRecord, player: PlayerState): void {
    this.cancelApproach(rec);
    if (rec.activity.kind !== "free") {
      rec.activity = { kind: "free" };
      player.activity.kind = "";
      player.activity.targetId = "";
      player.pose = "stand";
      player.speed = 0;
    }
    this.release(rec);
  }

  private release(rec: SessionRecord): void {
    if (rec.heldTargetId !== null) {
      this.taken.delete(rec.heldTargetId);
      rec.heldTargetId = null;
    }
  }

  private removePlayer(sessionId: string): void {
    const zoneId = this.state.players.get(sessionId)?.zoneId ?? "";
    const rec = this.recs.get(sessionId);
    if (rec) {
      this.release(rec);
      this.recs.delete(sessionId);
    }
    this.state.players.delete(sessionId);
    if (zoneId !== "") {
      this.onCallZoneLeft(
        zoneId,
        rec ? { userId: rec.userId, name: rec.name, clientSessionId: sessionId } : undefined,
      );
    }
  }
}

/** Plain movement only ever stands, walks or jogs; anything else starts from standing. */
function toSimPose(pose: string): "stand" | "walk" | "jog" {
  return pose === "walk" || pose === "jog" ? pose : "stand";
}

function defaultVerifier(): AuthVerifier {
  if (process.env.AUTH_MODE === "supabase") {
    throw new UnauthorizedError("unauthorized: auth not configured");
  }
  return new DevAuth();
}
