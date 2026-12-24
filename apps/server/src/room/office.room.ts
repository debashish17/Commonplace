import { Room, type Client } from "@colyseus/core";
import { AccessDenied, identify, type AccessConfig, type Identity } from "../access/identity.js";
import { CallBook } from "../calls/callBook.js";
import { liveKitFromEnv, mintCallToken, type LiveKitEnv } from "../calls/livekit.js";
import { ChatBook } from "../chat/chatBook.js";
import { processMeeting, type MeetingDeps } from "../meetings/pipeline.js";
import { keepRoomNote } from "../brain/notes.js";
import { syncBrain } from "../brain/writer.js";
import { dueReminder } from "../agent/brief.js";
import { MeetingRecorder, type Recording } from "../meetings/recorder.js";
import {
  CallAnswer,
  CallPrivacySet,
  CallStart,
  ChatHistoryRequest,
  ChatSend,
  CLIENT_MESSAGE,
  JoinOptions,
  MOVE_RATE_PER_SECOND,
  MoveIntent,
  MoveTarget,
  OFFICE_WALK,
  PROTOCOL_VERSION,
  RECONNECT_SECONDS,
  RecordsChanged,
  RequestDismiss,
  RoomAccessSet,
  RoomAdmit,
  RoomJoin,
  SitDown,
  OfficeSet,
  LAYOUT_PRESETS,
  THEMES,
  isLayoutId,
  isThemeId,
  officeLayout,
  setOfficeLayout,
  EmotePlay,
  LookSet,
  BODIES,
  SEATED,
  canDrinkAt,
  emoteClip,
  emoteSeconds,
  seatById,
  SIT_REACH,
  type Emote,
  type Look,
  SERVER_MESSAGE,
  StatusSet,
  TranscriptLineSend,
  dmPeer,
  TICK_DT,
  ADA_DESK,
  adaGoal,
  planWalk,
  stepAda,
  WORLD,
  inTheWay,
  stepPlayer,
  type Point,
  type SimPlayer,
} from "@office/shared";
import { FixedStep } from "./fixedStep.js";
import { InputQueue } from "./inputs.js";
import { OfficeState, PlayerState } from "./schema.js";

/** How often the room checks the wall clock for due ticks; FixedStep turns it into 20 Hz. */
const TICK_POLL_MS = 5;

type Session = {
  /** Room zone ids this person may enter (guests only; see canEnterRoom). */
  guestRooms: string[];
  route: Point[];
  inputs: InputQueue<SimPlayer>;
  moveHits: number[];
  /** M9: when the emote playing ends (ms since epoch). */
  emoteUntil?: number;
};

/**
 * The office: server-authoritative movement at a fixed tick (M0). Clients send held keys
 * (`move_intent`) or floor clicks (`move_target`); the room steps everyone with the shared
 * `stepPlayer` and sends one patch per batch of ticks, so each snapshot is the state of the tick
 * that set its `lastSeq` (the client reconciles against it). Calls, chat and status arrive in M1.
 */
export class OfficeRoom extends Room<{ state: OfficeState }> {
  private readonly sessions = new Map<string, Session>();
  /** Dropped sessions waiting in their reconnection window, by session id. */
  private readonly dropped = new Map<string, { userId: string; reconnection: ReturnType<Room["allowReconnection"]> }>();
  private readonly steps = new FixedStep(TICK_DT * 1000);
  private lastPoll = 0;
  private calls!: CallBook;
  private readonly chat = new ChatBook();
  /** LiveKit settings; tests set it before the room is created. */
  static liveKit: LiveKitEnv = liveKitFromEnv();
  /** Sign-in (M3): set at startup from env; tests set their own. */
  static access: AccessConfig = { allowNameJoin: true };
  /** Meeting notes (M5): the database and the LLM; null keeps nothing after a meeting. */
  static meetings: MeetingDeps | null = null;
  private readonly recorder = new MeetingRecorder((rec) => void this.saveMeeting(rec));
  private readonly lineHits = new Map<string, number[]>();

  override onCreate(): void {
    this.setState(new OfficeState());
    this.state.ada.x = ADA_DESK.x;
    this.state.ada.z = ADA_DESK.z;
    this.state.layout = officeLayout();
    const settings = OfficeRoom.meetings?.sql;
    if (settings) {
      settings`select layout, theme from public.office_settings limit 1`.then(
        ([row]) => { if (row) this.applyOffice({ layout: row.layout, theme: row.theme }); },
        () => undefined,
      );
    }
    this.patchRate = null;
    this.lastPoll = performance.now();
    this.setSimulationInterval(() => this.poll(), TICK_POLL_MS);
    this.onMessage(CLIENT_MESSAGE.moveIntent, (client, message) => this.onMoveIntent(client, message));
    this.onMessage(CLIENT_MESSAGE.moveTarget, (client, message) => this.onMoveTarget(client, message));
    this.calls = new CallBook(this.state, {
      send: (sessionId, type, message) => this.clients.getById(sessionId)?.send(type, message),
      grant: (sessionId, callId) => void this.grant(sessionId, callId),
      guestRooms: (sessionId) => this.sessions.get(sessionId)?.guestRooms ?? [],
      joined: (callId, place, sessionId) => {
        const p = this.state.players.get(sessionId);
        if (p) this.recorder.joined(callId, place || null, p.userId);
      },
      ended: (callId) => this.recorder.ended(callId),
    });
    this.handle(CLIENT_MESSAGE.transcriptLine, TranscriptLineSend, (c, m) => this.onLine(c, m.callId, m.text));
    this.handle(CLIENT_MESSAGE.statusSet, StatusSet, (c, m) => this.calls.setStatus(c.sessionId, m.status));
    this.handle(CLIENT_MESSAGE.callStart, CallStart, (c, m) => this.calls.start(c.sessionId, m.to));
    this.handle(CLIENT_MESSAGE.callAnswer, CallAnswer, (c, m) => this.calls.answer(c.sessionId, m.callId, m.accept));
    this.onMessage(CLIENT_MESSAGE.callLeave, (client) => this.calls.leave(client.sessionId));
    this.onMessage(CLIENT_MESSAGE.requestsGet, (client) => {
      const player = this.state.players.get(client.sessionId);
      if (player) client.send(SERVER_MESSAGE.requests, this.calls.requestsFor(player.userId));
    });
    this.handle(CLIENT_MESSAGE.callPrivacySet, CallPrivacySet, (c, m) => this.calls.setPrivacy(c.sessionId, m.callId, m.privacy));
    this.handle(CLIENT_MESSAGE.roomJoin, RoomJoin, (c, m) => this.calls.joinRoom(c.sessionId, m.zoneId));
    this.handle(CLIENT_MESSAGE.roomAdmit, RoomAdmit, (c, m) => this.calls.admit(c.sessionId, m.zoneId, m.sessionId, m.admit));
    this.handle(CLIENT_MESSAGE.roomAccessSet, RoomAccessSet, (c, m) => this.calls.setAccess(c.sessionId, m.zoneId, m.access));
    this.handle(CLIENT_MESSAGE.requestDismiss, RequestDismiss, (c, m) => this.calls.dismissRequest(c.sessionId, m.fromUserId));
    // M4: tell everyone else to reload a client's records. Guests change no records.
    this.handle(CLIENT_MESSAGE.recordsChanged, RecordsChanged, (c, m) => {
      if (this.state.players.get(c.sessionId)?.role === "guest") return;
      this.broadcast(SERVER_MESSAGE.recordsChanged, m, { except: c });
      this.brainSoon();
    });
    this.handle(CLIENT_MESSAGE.chatSend, ChatSend, (c, m) => this.onChat(c, m.channel, m.text));
    this.handle(CLIENT_MESSAGE.chatHistory, ChatHistoryRequest, (c, m) => this.onHistory(c, m.channel));
    // M9: sitting, drinks, emotes and looks.
    this.handle(CLIENT_MESSAGE.sit, SitDown, (c, m) => this.sit(c, m.seatId));
    this.onMessage(CLIENT_MESSAGE.stand, (c) => this.standUp(c.sessionId));
    this.onMessage(CLIENT_MESSAGE.drink, (c) => this.drink(c.sessionId));
    this.handle(CLIENT_MESSAGE.emote, EmotePlay, (c, m) => this.emote(c.sessionId, m.emote));
    this.handle(CLIENT_MESSAGE.lookSet, LookSet, (c, m) => this.setLook(c.sessionId, m.look));
    this.handle(CLIENT_MESSAGE.officeSet, OfficeSet, (c, m) => this.onOfficeSet(c, m));
  }

  /** Who is joining (M3): a verified sign-in, or a development name join. Refuses everyone else. */
  override async onAuth(_client: Client, options: unknown): Promise<Identity> {
    const parsed = JoinOptions.safeParse(options);
    if (!parsed.success) throw new Error("invalid_message: bad join options");
    if (parsed.data.protocol !== PROTOCOL_VERSION) {
      throw new Error(`protocol_mismatch: expected ${PROTOCOL_VERSION}`);
    }
    try {
      return await identify(parsed.data, OfficeRoom.access);
    } catch (e) {
      throw e instanceof AccessDenied ? e : new AccessDenied("could not check your sign-in");
    }
  }

  override onJoin(client: Client, _options: unknown, who: Identity): void {
    this.releaseDropped(who.userId);
    this.brainSoon(); // records may have changed outside the office (a seed, an import)
    // M8: a reminder about promises coming due on your clients, once as you arrive.
    const sql = OfficeRoom.meetings?.sql;
    if (sql && who.role !== "guest" && /^[0-9a-f-]{36}$/i.test(who.userId)) {
      dueReminder(sql, who.userId, new Date().toISOString().slice(0, 10)).then(
        (text) => { if (text) client.send(SERVER_MESSAGE.notice, { text }); },
        () => undefined,
      );
    }
    const at = this.freeSpawn();
    const player = new PlayerState();
    player.id = client.sessionId;
    player.userId = who.userId;
    player.name = who.name;
    player.role = who.role;
    player.x = at.x;
    player.z = at.z;
    this.state.players.set(client.sessionId, player);
    if (sql && /^[0-9a-f-]{36}$/i.test(who.userId)) {
      sql`select look from public.people where id = ${who.userId}`.then(
        ([row]) => { if (row?.look && this.state.players.get(client.sessionId) === player) player.look = JSON.stringify(row.look); },
        () => undefined,
      );
    }
    this.sessions.set(client.sessionId, { guestRooms: who.guestRooms, route: [], inputs: new InputQueue<SimPlayer>(), moveHits: [] });
  }

  override async onDrop(client: Client): Promise<void> {
    const reconnection = this.allowReconnection(client, RECONNECT_SECONDS);
    const userId = this.state.players.get(client.sessionId)?.userId ?? "";
    this.dropped.set(client.sessionId, { userId, reconnection });
    try {
      await reconnection;
    } catch {
      // The window expired, or the same person joined again (releaseDropped); onLeave removes them.
    } finally {
      this.dropped.delete(client.sessionId);
    }
  }

  /**
   * A refreshed page cannot reconnect (its socket closed), so its old self would linger for
   * RECONNECT_SECONDS beside the new one. A new join from the same browser ends that wait now.
   */
  private releaseDropped(userId: string): void {
    for (const [sessionId, entry] of this.dropped) {
      if (entry.userId !== userId) continue;
      this.dropped.delete(sessionId);
      entry.reconnection.reject(false);
    }
  }

  override onLeave(client: Client): void {
    this.calls.gone(client.sessionId);
    this.state.players.delete(client.sessionId);
    this.sessions.delete(client.sessionId);
    this.lineHits.delete(client.sessionId);
  }

  override onDispose(): void {
    if (this.brainTimer) clearTimeout(this.brainTimer);
    this.calls.dispose();
  }

  /** A caption line (M5): kept for business calls, shown to the call. At most 3 a second. */
  private onLine(client: Client, callId: string, text: string): void {
    const player = this.state.players.get(client.sessionId);
    const call = this.state.calls.get(callId);
    if (!player || !call) return;
    const now = Date.now();
    const hits = (this.lineHits.get(client.sessionId) ?? []).filter((t) => now - t < 1000);
    if (hits.length >= 3) return;
    hits.push(now);
    this.lineHits.set(client.sessionId, hits);
    const kept = this.recorder.line({ id: call.id, place: call.place, privacy: call.privacy, members: [...call.members] },
      { sessionId: player.id, userId: player.userId, name: player.name }, text);
    if (!kept) return;
    for (const member of call.members) this.clients.getById(member)?.send(SERVER_MESSAGE.caption, { callId, speaker: player.name, text });
  }

  /** The meeting ended: notes, topics and proposals, then tell the attendees and every view. */
  private adaPath: Point[] = [];
  private adaGoalKey = "desk";
  /** M8: Ada walks to the room of a business meeting, and back to her desk after. */
  private stepAda(): void {
    const ada = this.state.ada;
    const goal = adaGoal([...this.state.calls.values()]);
    const key = goal.zoneId ?? "desk";
    if (key !== this.adaGoalKey) {
      this.adaGoalKey = key;
      this.adaPath = planWalk({ x: ada.x, z: ada.z }, goal.point);
    }
    if (!this.adaPath.length && ada.speed === 0) return;
    const next = stepAda({ x: ada.x, z: ada.z, facing: ada.facing, speed: ada.speed, path: this.adaPath }, TICK_DT);
    this.adaPath = next.path;
    ada.x = next.x;
    ada.z = next.z;
    ada.facing = next.facing;
    ada.speed = next.speed;
    ada.zoneId = next.path.length ? "" : goal.zoneId ?? "";
    ada.activity = next.path.length ? "walking" : goal.zoneId ? "meeting" : "desk";
  }

  private brainTimer: ReturnType<typeof setTimeout> | null = null;
  /** M7: rewrite the brain shortly after records change (coalesced), then tell every view. */
  private brainSoon(): void {
    const sql = OfficeRoom.meetings?.sql;
    if (!sql || this.brainTimer) return;
    this.brainTimer = setTimeout(() => {
      this.brainTimer = null;
      syncBrain(sql).then(
        () => this.broadcast(SERVER_MESSAGE.brainChanged, {}),
        () => console.warn("[brain] could not update the brain"),
      );
    }, 500);
  }

  private async saveMeeting(rec: Recording): Promise<void> {
    const tell = (type: string, message: unknown) => {
      for (const p of this.state.players.values()) if (rec.attendees.has(p.userId)) this.clients.getById(p.id)?.send(type, message);
    };
    const deps = OfficeRoom.meetings;
    if (!deps) {
      tell(SERVER_MESSAGE.notice, { text: "The meeting ended. Notes need the database (sign-in), so nothing was kept." });
      return;
    }
    try {
      const result = await processMeeting(rec, deps);
      tell(SERVER_MESSAGE.meetingSaved, { meetingId: result.id, topics: result.topics, unplaced: result.unplaced, proposals: result.proposals });
      for (const clientId of result.clients) this.broadcast(SERVER_MESSAGE.recordsChanged, { clientId });
      this.brainSoon();
    } catch {
      // Never log the transcript or the records; the attendees hear that it failed.
      tell(SERVER_MESSAGE.notice, { text: "Could not save the meeting notes." });
    }
  }

  /** Register a handler that only sees messages its schema accepts; others are dropped. */
  private handle<T>(type: string, schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, fn: (client: Client, message: T) => void): void {
    this.onMessage(type, (client, message) => {
      const parsed = schema.safeParse(message);
      if (parsed.success && this.state.players.has(client.sessionId)) fn(client, parsed.data);
    });
  }

  /** Send a new call member their LiveKit access (or none when media is off). Never logs the token. */
  private async grant(sessionId: string, callId: string): Promise<void> {
    const client = this.clients.getById(sessionId);
    const player = this.state.players.get(sessionId);
    if (!client || !player) return;
    const env = OfficeRoom.liveKit;
    let token: string | null = null;
    try {
      token = env ? await mintCallToken(env, callId, sessionId, player.name) : null;
    } catch {
      token = null;
    }
    if (player.callId !== callId) return; // left again while the token was minted
    client.send(SERVER_MESSAGE.token, { callId, url: token ? env!.url : null, token });
  }

  private onChat(client: Client, channel: string, text: string): void {
    const player = this.state.players.get(client.sessionId);
    if (!player) return;
    const message = this.chat.post(channel, player.userId, player.name, text);
    if (!message) return;
    const sql = OfficeRoom.meetings?.sql;
    if (sql && channel.startsWith("room:") && player.role !== "guest") {
      keepRoomNote(sql, channel.slice(5), player.userId, text).then((kept) => { if (kept) this.brainSoon(); }, () => undefined);
    }
    if (!channel.startsWith("dm:")) {
      this.broadcast(SERVER_MESSAGE.chat, message);
      return;
    }
    const peer = dmPeer(channel, player.userId);
    for (const p of this.state.players.values()) {
      if (p.userId === player.userId || p.userId === peer) this.clients.getById(p.id)?.send(SERVER_MESSAGE.chat, message);
    }
  }

  private onHistory(client: Client, channel: string): void {
    const player = this.state.players.get(client.sessionId);
    const messages = player ? this.chat.history(channel, player.userId) : null;
    if (messages) client.send(SERVER_MESSAGE.chatHistory, { channel, messages });
  }

  private onMoveIntent(client: Client, message: unknown): void {
    const session = this.sessions.get(client.sessionId);
    const parsed = MoveIntent.safeParse(message);
    if (!session || !parsed.success || !this.withinRate(session)) return;
    const { seq, dx, dz, run } = parsed.data;
    if (dx || dz) this.standUp(client.sessionId);
    session.inputs.push({ input: { kind: "intent", dx, dz, run }, seq });
  }

  private onMoveTarget(client: Client, message: unknown): void {
    const session = this.sessions.get(client.sessionId);
    const parsed = MoveTarget.safeParse(message);
    if (!session || !parsed.success || !this.withinRate(session)) return;
    if (!OFFICE_WALK.isWalkable(parsed.data.x, parsed.data.z)) return;
    const { seq, x, z } = parsed.data;
    this.standUp(client.sessionId);
    session.inputs.push({ input: { kind: "target", x, z }, seq });
  }

  /** At most MOVE_RATE_PER_SECOND movement messages in any second; extras are dropped. */
  private withinRate(session: Session): boolean {
    const now = Date.now();
    session.moveHits = session.moveHits.filter((t) => now - t < 1000);
    if (session.moveHits.length >= MOVE_RATE_PER_SECOND) return false;
    session.moveHits.push(now);
    return true;
  }

  /** Run the ticks the wall clock says are due, then send their patch. */
  private poll(): void {
    const now = performance.now();
    const due = this.steps.advance(now - this.lastPoll);
    this.lastPoll = now;
    for (let i = 0; i < due; i += 1) this.tick();
    if (due > 0) this.broadcastPatch();
  }

  /** One fixed step for everyone. Exposed for tests. */
  tick(): void {
    this.stepAda();
    for (const [id, player] of this.state.players.entries()) {
      const session = this.sessions.get(id);
      if (session) this.stepOne(player, session, this.othersThan(id));
    }
  }

  private stepOne(player: PlayerState, session: Session, others: readonly Point[]): void {
    if (player.emote && Date.now() >= (session.emoteUntil ?? 0)) player.emote = "";
    if (player.seat) {
      // Seated: inputs only acknowledge (a real move stands them up first, in onMove*).
      const move = session.inputs.next();
      if (move.kind === "apply" || move.kind === "ack") player.lastSeq = move.seq;
      return;
    }
    const sim: SimPlayer = {
      x: player.x,
      z: player.z,
      facing: player.facing,
      pose: player.pose,
      speed: player.speed,
      route: session.route,
    };
    const move = session.inputs.next({ ...sim, route: [...sim.route] });
    if (move.kind === "ack") {
      player.lastSeq = move.seq;
      return;
    }
    if (move.kind === "apply") {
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
    session.route = sim.route;
    if (sim.speed > 0) {
      // Walking off ends a drink and any emote.
      if (player.action === "drink") player.action = "";
      if (player.emote) player.emote = "";
    }
  }

  /** M10: an admin changes the layout or theme; it is kept for the next start. */
  private onOfficeSet(client: Client, m: OfficeSet): void {
    const player = this.state.players.get(client.sessionId);
    if (!player || player.role !== "admin") return void client.send(SERVER_MESSAGE.notice, { text: "Only an admin can change the office." });
    const layout = m.layout && isLayoutId(m.layout) ? m.layout : undefined;
    const theme = m.theme && isThemeId(m.theme) ? m.theme : undefined;
    if (!layout && !theme) return;
    const changed = this.applyOffice({ layout, theme });
    if (!changed) return;
    const sql = OfficeRoom.meetings?.sql;
    if (sql) {
      const by = /^[0-9a-f-]{36}$/i.test(player.userId) ? player.userId : null;
      sql`update public.office_settings set layout = ${this.state.layout}, theme = ${this.state.theme}, updated_by = ${by}, updated_at = now()`.catch(() => undefined);
    }
    const what = layout ? LAYOUT_PRESETS.find((p) => p.id === layout)?.name : THEMES.find((t) => t.id === theme)?.name;
    this.broadcast(SERVER_MESSAGE.notice, { text: `${player.name} changed the office to ${what}.` });
  }

  /**
   * Put a layout and theme in place. A new layout moves furniture, so everyone stands up, anyone
   * now inside furniture steps to the nearest open floor, and walks in progress start again.
   */
  private applyOffice(next: { layout?: string; theme?: string }): boolean {
    let changed = false;
    if (next.theme && isThemeId(next.theme) && next.theme !== this.state.theme) {
      this.state.theme = next.theme;
      changed = true;
    }
    if (next.layout && setOfficeLayout(next.layout)) {
      this.state.layout = next.layout;
      for (const [id, p] of this.state.players.entries()) {
        p.seat = "";
        if (p.action !== "drink") p.action = "";
        if (!OFFICE_WALK.isWalkable(p.x, p.z)) {
          const free = OFFICE_WALK.nearestWalkable({ x: p.x, z: p.z }, 3) ?? WORLD.spawn;
          p.x = free.x;
          p.z = free.z;
        }
        const session = this.sessions.get(id);
        if (session) {
          session.route = [];
          session.inputs = new InputQueue<SimPlayer>();
        }
      }
      this.adaGoalKey = "";   // Ada plans her walk again on the next tick
      changed = true;
    }
    return changed;
  }

  /** M9: sit in a seat near you, if it is free. A desk chair means typing. */
  private sit(client: Client, seatId: string): void {
    const player = this.state.players.get(client.sessionId);
    const session = this.sessions.get(client.sessionId);
    const seat = seatById(seatId);
    if (!player || !session || !seat || player.seat === seat.id) return;
    const taken = [...this.state.players.values()].some((p) => p.id !== player.id && p.seat === seat.id);
    if (taken) return void client.send(SERVER_MESSAGE.notice, { text: "Someone is sitting there." });
    const from = player.seat ? seatById(player.seat)?.out ?? player : player;
    if (Math.hypot(from.x - seat.x, from.z - seat.z) > SIT_REACH) return;
    player.x = seat.x;
    player.z = seat.z;
    player.facing = seat.facing;
    player.pose = "stand";
    player.speed = 0;
    player.seat = seat.id;
    player.action = seat.kind === "desk" ? "type" : "sit";
    player.emote = "";
    session.route = [];
    session.inputs = new InputQueue<SimPlayer>();
  }

  /** M9: get up from a seat to its stand-up spot. */
  private standUp(sessionId: string): void {
    const player = this.state.players.get(sessionId);
    if (!player?.seat) return;
    const seat = seatById(player.seat);
    if (seat) {
      player.x = seat.out.x;
      player.z = seat.out.z;
    }
    player.seat = "";
    player.action = "";
    player.emote = "";
  }

  /** M9: have a drink (or put it down), in a kitchen. */
  private drink(sessionId: string): void {
    const player = this.state.players.get(sessionId);
    if (!player || player.seat || !canDrinkAt(player)) return;
    player.action = player.action === "drink" ? "" : "drink";
  }

  /** M9: play an emote; seated, only those with a seated version. */
  private emote(sessionId: string, emote: Emote): void {
    const player = this.state.players.get(sessionId);
    const session = this.sessions.get(sessionId);
    if (!player || !session) return;
    const seated = SEATED.has(player.action);
    if (!emoteClip(emote, seated)) return;
    player.emote = emote;
    session.emoteUntil = Date.now() + emoteSeconds(emote, seated) * 1000;
  }

  /** M9: a new look, shown to everyone and kept for signed-in people. */
  private setLook(sessionId: string, look: Look): void {
    const player = this.state.players.get(sessionId);
    if (!player || !BODIES.some((b) => b.id === look.body)) return;
    player.look = JSON.stringify(look);
    const sql = OfficeRoom.meetings?.sql;
    if (sql && /^[0-9a-f-]{36}$/i.test(player.userId)) {
      sql`update public.people set look = ${sql.json(look)} where id = ${player.userId}`.catch(() => undefined);
    }
  }

  private othersThan(id: string): Point[] {
    const others: Point[] = [];
    for (const [otherId, p] of this.state.players.entries()) {
      if (otherId !== id && inTheWay(p.pose)) others.push({ x: p.x, z: p.z });
    }
    return others;
  }

  /** The spawn, or the nearest walkable point beside it nobody stands on. */
  private freeSpawn(): Point {
    const taken = (p: Point) =>
      [...this.state.players.values()].some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 0.6);
    const spawn = { x: WORLD.spawn.x, z: WORLD.spawn.z };
    if (!taken(spawn)) return spawn;
    for (let ring = 1; ring <= 6; ring += 1) {
      for (let k = 0; k < 8 * ring; k += 1) {
        const a = (k / (8 * ring)) * Math.PI * 2;
        const p = { x: spawn.x + Math.cos(a) * 0.7 * ring, z: spawn.z + Math.sin(a) * 0.7 * ring };
        if (OFFICE_WALK.isWalkable(p.x, p.z) && !taken(p)) return p;
      }
    }
    return spawn;
  }
}
