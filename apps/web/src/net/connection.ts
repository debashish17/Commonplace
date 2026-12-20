import { Client, getStateCallbacks, type Room } from "@colyseus/sdk";
import {
  CLIENT_MESSAGE,
  ChatHistory,
  ChatMessage,
  JoinOptions,
  MeetingInvite,
  PROTOCOL_VERSION,
  RECONNECT_SECONDS,
  RecordsChanged,
  SERVER_MESSAGE,
  ServerError,
  ZoneEvent,
  type AvatarLook,
  type CallEndConfirm as CallEndConfirmView,
  type ChatMessage as ChatMessageView,
  type GoToPlace,
  type MeetingInvite as MeetingInviteView,
  type NpcView,
  type PlayerView,
  type Status,
} from "@office/shared";
import { useRecords } from "../api/records.js";
import { currentWorkspaceId, getAuthToken } from "../auth/session.js";
import { bindCaptionRoom, sendCaption } from "../calls/captions/index.js";
import { useMe } from "../office/me.js";
import {
  toNpcView,
  toPlayerView,
  type RawNpcState,
  type RawPlayerState,
} from "./interp.js";
import { useNet } from "./store.js";

/**
 * The office room connection (P2-B task 1): `@colyseus/sdk` to `VITE_SERVER_URL`, the
 * token in `client.auth.token`, join `office` with `JoinOptions`, state through
 * `getStateCallbacks(room)`, status into the net store.
 *
 * With no server the office stays single-player: the join is retried a few times with
 * backoff and then gives up quietly (`offline`), exactly as today. A dropped room
 * reconnects with backoff inside the server's `RECONNECT_SECONDS` window
 * (`reconnecting`), falling back to a fresh join when the window expires.
 *
 * The local avatar reads its snapshots through `getSelfSnapshot()` and sends through
 * `netSend`; both are plain module state, so the frame loop never re-renders React.
 */

type OfficeRoom = Room;

interface RawState {
  players: Map<string, RawPlayerState>;
  npcs: Map<string, RawNpcState>;
}

export interface NetError {
  code: string;
  message: string;
  /** Counts every error received; the avatar handles each number once. */
  n: number;
}

const JOIN_BACKOFF_MS = [0, 500, 1500, 3500];
const RECONNECT_BACKOFF_MS = [500, 1000, 2000, 4000, 8000];

let generation = 0;
let client: Client | null = null;
let room: OfficeRoom | null = null;
let reconnectionToken: string | null = null;
/** Set when the page was hidden for good and left the room; a back-forward restore rejoins. */
let leftOnHide = false;
let latestSelf: PlayerView | null = null;
/** The live room's change batcher; cancelled on teardown, drop and room replacement. */
let activeBatch: PlayerUpdateBatch | null = null;
let lastError: NetError | null = null;
let errorCount = 0;
/** Counts this module's `go_to` messages; see `netSend.goTo`. */
let goToSeq = 0;

export function serverUrl(): string {
  return import.meta.env.VITE_SERVER_URL ?? "http://localhost:2567";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function setRoom(next: OfficeRoom | null): void {
  room = next;
  if (next) reconnectionToken = next.reconnectionToken;
}

/** True while the avatar should run the online simulation (including reconnect grace). */
export function isOnline(): boolean {
  const status = useNet.getState().status;
  return (
    (status === "online" || status === "reconnecting") &&
    useNet.getState().selfId !== null
  );
}

/** The latest snapshot of the local player, or null before the first one arrives. */
export function getSelfSnapshot(): PlayerView | null {
  return latestSelf;
}

/** The seats and counter spots the room holds for someone (OfficeState.taken), empty offline. */
export function getReserved(): ReadonlySet<string> {
  const taken = (room?.state as { taken?: Iterable<string> } | undefined)?.taken;
  return new Set(taken ?? []);
}

export type MeetingInviteHandler = (invite: MeetingInviteView) => void;

const inviteListeners = new Set<MeetingInviteHandler>();

/**
 * Phase 6 (P6-B): subscribe to `meeting_invite` (a booking that names you). Returns an
 * unsubscribe function. Offline the set stays empty: the panel lists open bookings.
 */
export function onMeetingInvite(fn: MeetingInviteHandler): () => void {
  inviteListeners.add(fn);
  return () => {
    inviteListeners.delete(fn);
  };
}

export function getLastError(): NetError | null {
  return lastError;
}

function noteError(code: string, message: string): void {
  errorCount += 1;
  lastError = { code, message, n: errorCount };
}

/** Every message the client sends; each is a no-op until a room is attached. */
export const netSend = {
  moveIntent(seq: number, dx: -1 | 0 | 1, dz: -1 | 0 | 1, run: boolean): void {
    room?.send(CLIENT_MESSAGE.moveIntent, { seq, dx, dz, run });
  },
  moveTarget(seq: number, x: number, z: number): void {
    room?.send(CLIENT_MESSAGE.moveTarget, { seq, x, z });
  },
  activityStart(seq: number, targetId: string): void {
    room?.send(CLIENT_MESSAGE.activityStart, { seq, targetId });
  },
  activityStop(seq: number): void {
    room?.send(CLIENT_MESSAGE.activityStop, { seq });
  },
  chat(text: string): void {
    room?.send(CLIENT_MESSAGE.chatSend, { text });
  },
  caption(text: string, final: boolean): void {
    if (room) sendCaption(room, text, final);
  },
  /**
   * Explicit call admission for this connection (sent only after a
   * Join), declaring end-confirmation capability: this client answers
   * scoped `call_end_request`s before a live save (V2-3B.3 completion).
   */
  callAdmit(zoneId: string, sessionId: string): void {
    room?.send(CLIENT_MESSAGE.callAdmit, { zoneId, sessionId, endConfirm: true });
  },
  /** Revoke this connection's call admission (leave call/room). */
  callLeave(zoneId: string, sessionId: string): void {
    room?.send(CLIENT_MESSAGE.callLeave, { zoneId, sessionId });
  },
  /** Participant end confirmation for one server end attempt (counts only, never speech). */
  callEndConfirm(message: CallEndConfirmView): void {
    room?.send(CLIENT_MESSAGE.callEndConfirm, message);
  },
  teleport(x: number, z: number): void {
    room?.send(CLIENT_MESSAGE.teleportAdmin, { x, z });
  },
  status(status: Status): void {
    room?.send(CLIENT_MESSAGE.statusSet, { status });
  },
  /**
   * Phase 6 (P6-A): walk to the home desk (`desk`, status `working`) or take a break
   * (`break`, status `on_break`). `seq` counts this module's own `go_to` messages: the
   * avatar's predictor owns the movement seqs and a button has no tick, so the `go_to`
   * handler must not treat it as a predictor seq.
   */
  goTo(place: GoToPlace): void {
    goToSeq += 1;
    room?.send(CLIENT_MESSAGE.goTo, { seq: goToSeq, place });
  },
  look(): void {
    const look = useMe.getState().look;
    room?.send(CLIENT_MESSAGE.lookSet, { look });
  },
};

const offlineSend = {
  chat: () => undefined,
  status: () => undefined,
};

function joinOptions(): JoinOptions {
  const me = useMe.getState();
  return JoinOptions.parse({
    protocol: PROTOCOL_VERSION,
    displayName: me.name.trim() || "Maya",
    workspaceId: currentWorkspaceId(),
    look: me.look,
  });
}

/**
 * Coalesces one decoded room patch into a single store publication (Phase 4 batch
 * updates). The Colyseus decoder applies every field of a patch before firing any
 * callback, and the room then fires `onStateChange` once for that patch, so the
 * per-player `onAdd`/`onChange`/`onRemove` callbacks only queue the raw decoder
 * objects (last write per id wins, preserving join/remove ordering) and `flush`
 * converts and publishes them once: one record copy per changed slice instead of
 * one per changed player, and unchanged views keep their identity.
 *
 * Conversion reads the live raw objects at flush time, which is safe because a
 * flush always lands before the next patch can decode: synchronously in
 * `onStateChange` after the patch, or in a microtask (before the next socket
 * message task) for changes queued outside a patch, e.g. players that already
 * exist when the callbacks register and fire `onAdd` immediately. The local
 * player is the exception: its view is converted and stored synchronously in the
 * callback so prediction never waits for the batch to close. A cancelled batch
 * (teardown, drop, room replacement) or a stale generation drops its queue
 * without publishing.
 */
type PendingPlayer =
  | { kind: "upsert"; raw: RawPlayerState; selfView?: PlayerView }
  | { kind: "remove" };

type PendingNpc = { kind: "upsert"; raw: RawNpcState } | { kind: "remove" };

interface PlayerBatchDeps {
  players(): Record<string, PlayerView>;
  npcs(): Record<string, NpcView>;
  /** Publish one coalesced change; an `undefined` slice keeps its current record. */
  publish(players: Record<string, PlayerView> | undefined, npcs: Record<string, NpcView> | undefined): void;
  setSelf(view: PlayerView | null): void;
  isCurrent(): boolean;
}

class PlayerUpdateBatch {
  private readonly pendingPlayers = new Map<string, PendingPlayer>();
  private readonly pendingNpcs = new Map<string, PendingNpc>();
  private cancelled = false;
  private scheduled = false;
  private scheduleToken = 0;

  constructor(private readonly deps: PlayerBatchDeps) {}

  private live(): boolean {
    return !this.cancelled && this.deps.isCurrent();
  }

  upsertPlayer(id: string, raw: RawPlayerState, isSelf: boolean): void {
    if (!this.live()) return;
    if (isSelf) {
      const view = toPlayerView(raw);
      this.deps.setSelf(view);
      this.pendingPlayers.set(id, { kind: "upsert", raw, selfView: view });
    } else {
      this.pendingPlayers.set(id, { kind: "upsert", raw });
    }
    this.schedule();
  }

  removePlayer(id: string, isSelf: boolean): void {
    if (!this.live()) return;
    if (isSelf) this.deps.setSelf(null);
    this.pendingPlayers.set(id, { kind: "remove" });
    this.schedule();
  }

  upsertNpc(id: string, raw: RawNpcState): void {
    if (!this.live()) return;
    this.pendingNpcs.set(id, { kind: "upsert", raw });
    this.schedule();
  }

  removeNpc(id: string): void {
    if (!this.live()) return;
    this.pendingNpcs.set(id, { kind: "remove" });
    this.schedule();
  }

  /** Drop everything queued and refuse further changes; queued microtasks no-op. */
  cancel(): void {
    this.cancelled = true;
    this.scheduled = false;
    this.scheduleToken += 1;
    this.pendingPlayers.clear();
    this.pendingNpcs.clear();
  }

  /** Publish the queued changes once, or nothing when the queue is empty or stale. */
  flush(): void {
    // Invalidate any queued microtask: this flush closes the batch.
    this.scheduled = false;
    this.scheduleToken += 1;
    if (this.cancelled) return;
    if (this.pendingPlayers.size === 0 && this.pendingNpcs.size === 0) return;
    if (!this.deps.isCurrent()) {
      this.pendingPlayers.clear();
      this.pendingNpcs.clear();
      return;
    }
    let players: Record<string, PlayerView> | undefined;
    if (this.pendingPlayers.size > 0) {
      players = { ...this.deps.players() };
      for (const [id, pending] of this.pendingPlayers) {
        if (pending.kind === "remove") {
          delete players[id];
        } else {
          players[id] = pending.selfView ?? toPlayerView(pending.raw);
        }
      }
    }
    let npcs: Record<string, NpcView> | undefined;
    if (this.pendingNpcs.size > 0) {
      npcs = { ...this.deps.npcs() };
      for (const [id, pending] of this.pendingNpcs) {
        if (pending.kind === "remove") {
          delete npcs[id];
        } else {
          npcs[id] = toNpcView(pending.raw);
        }
      }
    }
    this.pendingPlayers.clear();
    this.pendingNpcs.clear();
    this.deps.publish(players, npcs);
  }

  private schedule(): void {
    if (this.scheduled || this.cancelled) return;
    this.scheduled = true;
    const token = ++this.scheduleToken;
    queueMicrotask(() => {
      if (this.cancelled || !this.scheduled || token !== this.scheduleToken) return;
      this.flush();
    });
  }
}

function attach(newRoom: OfficeRoom, gen: number): void {
  setRoom(newRoom);
  // A replacement room supersedes the previous room's batch: anything it queued
  // (including a pending microtask flush) must never publish into this room.
  activeBatch?.cancel();
  const batch = new PlayerUpdateBatch({
    players: () => useNet.getState().players,
    npcs: () => useNet.getState().npcs,
    publish: (players, npcs) =>
      useNet.setState({
        ...(players ? { players } : {}),
        ...(npcs ? { npcs } : {}),
      }),
    setSelf: (view) => {
      latestSelf = view;
    },
    isCurrent: () => gen === generation,
  });
  activeBatch = batch;
  latestSelf = null;
  const selfId = newRoom.sessionId;
  useNet.setState({
    status: "online",
    selfId,
    players: {},
    npcs: {},
    chat: [],
    send: { chat: (text) => netSend.chat(text), status: (s) => netSend.status(s) },
  });

  newRoom.onMessage(SERVER_MESSAGE.chat, (message: unknown) => {
    if (gen !== generation) return;
    const parsed = ChatMessage.safeParse(message);
    if (!parsed.success) return;
    const view: ChatMessageView = parsed.data;
    useNet.setState((s) => ({ chat: [...s.chat, view].slice(-200) }));
  });
  newRoom.onMessage(SERVER_MESSAGE.chatHistory, (message: unknown) => {
    if (gen !== generation) return;
    const parsed = ChatHistory.safeParse(message);
    if (!parsed.success) return;
    useNet.setState({ chat: parsed.data.messages });
  });
  // History is pulled once the handlers above exist: a join-time push can arrive
  // before this attach runs and gets dropped with an SDK warning.
  newRoom.send(CLIENT_MESSAGE.historyRequest, {});
  newRoom.onMessage(SERVER_MESSAGE.recordsChanged, (message: unknown) => {
    if (gen !== generation) return;
    const parsed = RecordsChanged.safeParse(message);
    if (!parsed.success) return;
    void useRecords.getState().refetch(parsed.data.kinds);
  });
  newRoom.onMessage(SERVER_MESSAGE.zoneEvent, (message: unknown) => {
    if (gen !== generation) return;
    ZoneEvent.safeParse(message); // validated; no UI consumes it yet
  });
  newRoom.onMessage(SERVER_MESSAGE.meetingInvite, (message: unknown) => {
    if (gen !== generation) return;
    const parsed = MeetingInvite.safeParse(message);
    if (!parsed.success) return;
    for (const fn of inviteListeners) fn(parsed.data);
  });
  newRoom.onMessage(SERVER_MESSAGE.error, (message: unknown) => {
    if (gen !== generation) return;
    const parsed = ServerError.safeParse(message);
    if (!parsed.success) {
      noteError("invalid_message", "the server sent an unreadable error");
      return;
    }
    noteError(parsed.data.code, parsed.data.message);
  });
  newRoom.onError((code: number, message?: string) => {
    console.warn(`[net] room error ${code}: ${message ?? "no detail"}`);
  });
  // The SDK would retry a drop internally without telling us; P2-B drives
  // reconnection itself (ARCHITECTURE.md 12.2), so that stays off and every drop
  // ends here. A consented leave (stopNet) never reaches onDrop at all.
  newRoom.reconnection.enabled = false;
  newRoom.onDrop(() => {
    if (gen !== generation) return;
    // Queued-but-unflushed changes belong to the dead socket; discard them rather
    // than publish stale positions during the reconnect window.
    batch.cancel();
    useNet.setState({ status: "reconnecting", send: { ...offlineSend } });
  });
  newRoom.onLeave(() => {
    if (gen !== generation) return;
    // A consented leave (stopNet) already moved on; anything else is a drop.
    if (room === newRoom) setRoom(null);
    void reconnectLoop(gen);
  });

  // One publication per decoded patch: the room fires this once after the patch's
  // callbacks have queued their changes. Changes registered below that fire
  // outside a patch (immediate `onAdd` for existing players) flush via the
  // batch's microtask fallback instead.
  newRoom.onStateChange(() => batch.flush());

  const $ = getStateCallbacks(newRoom);
  const state = newRoom.state as unknown as RawState;
  $(state).players.onAdd((player: RawPlayerState, id: string) => {
    batch.upsertPlayer(id, player, id === selfId);
    // A patch touching only a nested child (a look_set changes nothing else) does not
    // trigger the parent's onChange, so the children report too; the batch merely
    // re-queues the live decoder object, making a repeated report harmless.
    const refresh = () => batch.upsertPlayer(id, player, id === selfId);
    $(player).onChange(refresh);
    $(player.look).onChange(refresh);
    $(player.activity).onChange(refresh);
  });
  $(state).players.onRemove((_player: RawPlayerState, id: string) => {
    batch.removePlayer(id, id === selfId);
  });
  $(state).npcs.onAdd((npc: RawNpcState, id: string) => {
    batch.upsertNpc(id, npc);
    const refresh = () => batch.upsertNpc(id, npc);
    $(npc).onChange(refresh);
    $(npc.look).onChange(refresh); // nested-only patches do not reach the parent
  });
  $(state).npcs.onRemove((_npc: RawNpcState, id: string) => {
    batch.removeNpc(id);
  });
  // Live captions arrive on this room (P5-C R2): bound once per room object,
  // exactly like the chat/history handlers above.
  bindCaptionRoom(newRoom);
  // A client that drops and rejoins inside the window misses `records_changed`
  // broadcasts while away (P3-C request 2): reload every records slice on attach.
  void useRecords.getState().load();
}

/** A look change sends `look_set` (P2-B task 4); the join options carry the first look.
 * Compared and sent from the avatar's online tick, the same path as movement: a look
 * picked while offline (or mid-reconnect) goes out on the next tick with a room attached.
 * `lastSentLook` is the look the current seat joined with, or last sent for it. */
let lastSentLook: AvatarLook | null = null;

export function syncLook(): void {
  const look = useMe.getState().look;
  if (room && look !== lastSentLook) {
    lastSentLook = look;
    netSend.look();
  }
}

/**
 * Start the connection in the background. Idempotent per mount generation: calling it
 * again while a connection lives does nothing, and `stopNet` cancels a pending join.
 */
export function startNet(): void {
  if (room || useNet.getState().status !== "offline") return;
  const gen = generation + 1;
  generation = gen;
  useNet.setState({ status: "connecting" });
  void joinLoop(gen);
}

export function stopNet(): void {
  leftOnHide = false;
  generation += 1;
  activeBatch?.cancel();
  activeBatch = null;
  const leaving = room;
  setRoom(null);
  reconnectionToken = null;
  latestSelf = null;
  client = null;
  // Remote people are cleared: frozen ghosts must not linger in single-player.
  useNet.setState({ status: "offline", selfId: null, players: {}, npcs: {}, send: { ...offlineSend } });
  if (leaving) void leaving.leave().catch(() => undefined);
}

async function joinLoop(gen: number): Promise<void> {
  for (const wait of JOIN_BACKOFF_MS) {
    if (gen !== generation) return;
    if (wait > 0) await sleep(wait);
    if (gen !== generation) return;
    try {
      const next = new Client(serverUrl());
      // The auth session's token (`dev:<name>` locally, the Supabase JWT otherwise),
      // read fresh on every attempt so a refreshed token is used on the next (re)connect.
      next.auth.token = (await getAuthToken()) ?? "";
      const opts = joinOptions();
      const newRoom = (await next.joinOrCreate("office", opts)) as OfficeRoom;
      if (gen !== generation) {
        void newRoom.leave().catch(() => undefined);
        return;
      }
      lastSentLook = opts.look;
      client = next;
      attach(newRoom, gen);
      return;
    } catch (err) {
      if (gen !== generation) return;
      console.warn(`[net] join failed: ${err instanceof Error ? err.message : err}`);
    }
  }
  if (gen !== generation) return;
  // No server: the office stays single-player, exactly as today.
  useNet.setState({ status: "offline", selfId: null, players: {}, npcs: {} });
}

async function reconnectLoop(gen: number): Promise<void> {
  if (gen !== generation || !client || !reconnectionToken) {
    if (gen === generation) {
      useNet.setState({ status: "offline", selfId: null, players: {}, npcs: {}, send: { ...offlineSend } });
    }
    return;
  }
  useNet.setState({ status: "reconnecting", send: { ...offlineSend } });
  const token = reconnectionToken;
  const deadline = Date.now() + RECONNECT_SECONDS * 1000;
  let attempt = 0;
  while (Date.now() < deadline) {
    if (gen !== generation) return;
    await sleep(RECONNECT_BACKOFF_MS[Math.min(attempt, RECONNECT_BACKOFF_MS.length - 1)]);
    if (gen !== generation) return;
    attempt += 1;
    try {
      const current = client;
      if (!current) return;
      const fresh = await getAuthToken();
      if (fresh) {
        current.auth.token = fresh;
      }
      const newRoom = (await current.reconnect(token)) as OfficeRoom;
      if (gen !== generation) {
        void newRoom.leave().catch(() => undefined);
        return;
      }
      attach(newRoom, gen);
      return;
    } catch (err) {
      if (gen !== generation) return;
      console.warn(`[net] reconnect failed: ${err instanceof Error ? err.message : err}`);
    }
  }
  // The window expired: try a fresh seat a few times, then go single-player.
  if (gen !== generation) return;
  await joinLoop(gen);
}

export interface OfficeNetHook {
  status(): string;
  selfId(): string | null;
  players(): Pick<
    PlayerView,
    "id" | "userId" | "name" | "x" | "z" | "pose" | "lastSeq" | "look"
  >[];
  lastError(): NetError | null;
  serverUrl(): string;
  /** Drop the socket without consent, as if the network failed (reconnect drill). */
  drop(): void;
}

/**
 * A refresh, a closed tab or a navigation away says goodbye (a consented leave), so the room
 * removes the avatar at once instead of holding it for the reconnect window. The server also
 * replaces a person's dropped session when they join again, for the cases where this message
 * does not get out. A page restored from the back-forward cache joins again.
 */
export function leaveOnPageHide(): void {
  if (!room && useNet.getState().status === "offline") return;
  stopNet();
  leftOnHide = true;
}
export function rejoinOnPageShow(event: { persisted: boolean }): void {
  if (!event.persisted || !leftOnHide) return;
  leftOnHide = false;
  startNet();
}
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", leaveOnPageHide);
  window.addEventListener("pageshow", rejoinOnPageShow);
}

if (import.meta.env.DEV && typeof window !== "undefined") {
  const hook: OfficeNetHook = {
    status: () => useNet.getState().status,
    selfId: () => useNet.getState().selfId,
    players: () =>
      Object.values(useNet.getState().players).map((p) => ({
        id: p.id,
        userId: p.userId,
        name: p.name,
        x: p.x,
        z: p.z,
        pose: p.pose,
        lastSeq: p.lastSeq,
        look: p.look,
      })),
    lastError: () => lastError,
    serverUrl: () => serverUrl(),
    drop: () => {
      void room?.leave(false);
    },
  };
  (window as unknown as Record<string, unknown>).__officeNet = hook;
}
