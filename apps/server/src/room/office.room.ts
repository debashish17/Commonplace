import { Room, type Client } from "@colyseus/core";
import { AccessDenied, identify, LOCAL_OFFICE, type AccessConfig, type Identity } from "../access/identity.js";
import type postgres from "postgres";
import { CallBook } from "../calls/callBook.js";
import { CallMedia, liveKitFromEnv, type LiveKitEnv } from "../calls/livekit.js";
import { ChatDesk, type ChatPerson } from "../chat/desk.js";
import { memoryChat, type ChatStore } from "../chat/store.js";
import { keepRoomNote } from "../brain/notes.js";
import { syncBrain } from "../brain/writer.js";
import { dueReminder } from "../agent/brief.js";
import { officeToday } from "../clock.js";
import { Cast, arrival } from "../demo/cast.js";
import type { DemoCopies } from "../demo/copies.js";
import { RateLimit } from "../limits.js";
import type { MeetingQueue, QueueEvent } from "../meetings/queue.js";
import { LAST_WORDS_MS, MeetingRecorder, type Journal, type Recording } from "../meetings/recorder.js";
import { oneAtATime } from "../sync.js";
import {
  CallAnswer,
  CallMediaAsk,
  CallPrivacySet,
  CallStart,
  ChatHistoryRequest,
  ChatSeen,
  ChatSend,
  CLIENT_MESSAGE,
  JoinOptions,
  MOVE_RATE_PER_SECOND,
  MoveIntent,
  MoveTarget,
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
  isScripted,
  isThemeId,
  floorOf,
  EmotePlay,
  LookSet,
  BODIES,
  SEATED,
  busySpot,
  emoteClip,
  emoteSeconds,
  SIT_FROM,
  type Emote,
  type Look,
  SERVER_MESSAGE,
  StatusSet,
  TranscriptLineSend,
  canEnterRoom,
  ROOM_ZONES,
  CLOSE_ELSEWHERE,
  CLOSE_REMOVED,
  type RoomPass,
  type Said,
  type TranscriptLineOut,
  TICK_DT,
  inTheWay,
  onFeetIn,
  seatedIn,
  upIn,
  stepPlayer,
  walkToSeat,
  zoneAt,
  type Point,
  type Seat,
  type SimPlayer,
} from "@office/shared";
import { AdaMoves } from "./ada.js";
import { Extras, type ExtrasView } from "./extras.js";
import { FixedStep } from "./fixedStep.js";
import { InputQueue } from "./inputs.js";
import { OfficeState, PlayerState, type CallState } from "./schema.js";

/** How often the room checks the wall clock for due ticks; FixedStep turns it into 20 Hz. */
const TICK_POLL_MS = 5;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** How long before a demo ends its visitor is told. */
const LAST_MINUTES = 5;

/** What the office keeps, and where. Without a database nothing outlives the server. */
export type OfficeServices = {
  sql: postgres.Sql | null;
  /** An office's chat. Null: each office keeps its chat in memory. */
  chat: ((office: string) => ChatStore) | null;
  /** Turns finished meetings into notes; null keeps nothing after a meeting. */
  meetings: MeetingQueue | null;
  /** Writes a meeting down as it is said. */
  journal: Journal | null;
  /** The public demo's offices; null when it is off. */
  copies?: Pick<DemoCopies, "get" | "met" | "entered" | "left"> | null;
};

type Session = {
  /** The rooms this person may enter (see canEnterRoom); their role is on their player. */
  guestRooms: readonly string[];
  closedRooms: readonly string[];
  roomNames?: RoomPass["roomNames"];
  route: Point[];
  /** See SimPlayer. */
  held?: number;
  inputs: InputQueue<SimPlayer>;
  moveHits: number[];
  /** M9: when the emote playing ends (ms since epoch). */
  emoteUntil?: number;
  /** The seat they went to last, when and from where; until `busy` they are in people's way there (ms since epoch). */
  sat?: { seat: Seat; at: number; from: Point; busy: number };
  /** When they are on their feet again (ms since epoch). */
  onFeet?: number;
};

/**
 * The office: server-authoritative movement at a fixed tick (M0). Clients send held keys
 * (`move_intent`) or floor clicks (`move_target`); the room steps everyone with the shared
 * `stepPlayer` and sends one patch per batch of ticks, so each snapshot is the state of the tick
 * that set its `lastSeq` (the client reconciles against it). Calls, chat, meeting notes and who
 * may enter which room each have their own module; this one connects them to people's sockets.
 */
export class OfficeRoom extends Room<{ state: OfficeState }> {
  /** The offices running in this process: the team's, and those of the visitors trying the demo. */
  private static readonly open = new Set<OfficeRoom>();
  /** Which office this room is. */
  office = LOCAL_OFFICE;
  /** Where people walk and sit: each office has a layout of its own. */
  private floor = floorOf("clusters");
  private readonly sessions = new Map<string, Session>();
  /** Dropped sessions waiting in their reconnection window, by session id. */
  private readonly dropped = new Map<string, { userId: string; reconnection: ReturnType<Room["allowReconnection"]> }>();
  private readonly steps = new FixedStep(TICK_DT * 1000);
  private lastPoll = 0;
  private calls!: CallBook;
  private media!: CallMedia;
  private chat!: ChatDesk;
  private recorder!: MeetingRecorder;
  /** In a visitor's copy of the demo: the scripted colleagues. */
  private cast: Cast | null = null;
  /** Who is in a call with nobody but them, and has not asked for sound: session id to call id. */
  private readonly quiet = new Map<string, string>();
  private readonly timers: ReturnType<typeof setTimeout>[] = [];
  /** How fast the scripted colleagues are, as a share of the real time (tests). */
  static pace = 1;
  /** LiveKit settings; tests set it before the room is created. */
  static liveKit: LiveKitEnv = liveKitFromEnv();
  static lastWordsMs = LAST_WORDS_MS;
  /** Sign-in (M3): set at startup from env; tests set their own. */
  static access: AccessConfig = { allowNameJoin: true };
  static services: OfficeServices = { sql: null, chat: null, meetings: null, journal: null };
  private readonly onNotes = (event: QueueEvent): void => this.notesReady(event);

  /** Somebody's role, name, team or rooms changed in the database: apply it to those who are here. */
  static accessChanged(): void {
    for (const office of OfficeRoom.open) void office.refreshPeople().catch(() => undefined);
  }

  /** An office's records changed over HTTP (Ada proposed something, a document came in): the team reloads. */
  static recordsChanged(of: string): void {
    for (const office of OfficeRoom.open) {
      if (office.office !== of) continue;
      office.tellTeam(SERVER_MESSAGE.recordsChanged, {});
      office.brainSoon();
    }
  }

  /** The user ids of everybody who is in an office now, in front of a browser. */
  /**
   * M12: who is in an office now, for a connector: where each stands and whether they are in a call,
   * as anybody in the office sees it. Nobody from the demo's script, and nothing of what is said.
   */
  static whosIn(of: string): { name: string; where: string; inCall: string | null }[] {
    const out: { name: string; where: string; inCall: string | null }[] = [];
    for (const office of OfficeRoom.open) {
      if (office.office !== of) continue;
      for (const [id, p] of office.state.players.entries()) {
        if (isScripted(id) || !office.clients.getById(id)) continue;
        const call = p.callId ? office.state.calls.get(p.callId) : undefined;
        const others = call ? [...call.members].filter((m) => m !== id).map((m) => office.state.players.get(m)?.name).filter(Boolean) : [];
        out.push({ name: p.name, where: zoneAt(p.x, p.z)?.name ?? "the office", inCall: call ? `${call.privacy === "business" ? "a business call" : "a call"} with ${others.join(", ") || "nobody yet"}` : null });
      }
    }
    return out;
  }

  /** M12: whether a call is still going on in an office. */
  static callLive(of: string, callId: string): boolean {
    for (const office of OfficeRoom.open) if (office.office === of && office.state.calls.has(callId)) return true;
    return false;
  }

  /**
   * M12: a chat message from somebody's connector. Through the office when it is open, so everyone
   * there sees it at once; kept in the database otherwise. The same checks either way (ChatDesk).
   */
  static async postFor(of: string, from: Omit<ChatPerson, "sessionId">, channel: string, text: string, via: string): ReturnType<ChatDesk["postAs"]> {
    const person = { ...from, sessionId: "" };
    for (const office of OfficeRoom.open) if (office.office === of) return office.chat.postAs(person, channel, text, via);
    const { sql, chat } = OfficeRoom.services;
    if (!sql || !chat) return "not sent";
    const desk = new ChatDesk(chat(of), {
      person: () => null,
      people: () => [],
      known: async (userId) => UUID.test(userId) && (await sql`select 1 from public.people where id = ${userId} and office_id = ${of}`).length > 0,
      send: () => undefined,
      posted: (message, by) => {
        if (message.channel.startsWith("room:") && by.role !== "guest") void keepRoomNote(sql, message.channel.slice(5), by.userId, message.text).catch(() => undefined);
      },
    });
    return desk.postAs(person, channel, text, via);
  }

  static hereIn(of: string): ReadonlySet<string> {
    const here = new Set<string>();
    for (const office of OfficeRoom.open) {
      if (office.office !== of) continue;
      for (const { sessionId } of office.clients) here.add(office.state.players.get(sessionId)?.userId ?? "");
    }
    return here;
  }

  override onCreate(options: { office?: string } = {}): void {
    this.office = options.office ?? LOCAL_OFFICE;
    OfficeRoom.open.add(this);
    this.setState(new OfficeState());
    this.ada = new AdaMoves(this.state.ada);
    this.ada.start(this.floor);
    const { sql: settings, chat, journal, meetings } = OfficeRoom.services;
    if (settings) {
      settings`select layout, theme from public.office_settings where office_id = ${this.office}`.then(
        ([row]) => { if (row) this.applyOffice({ layout: row.layout, theme: row.theme }); },
        () => undefined,
      );
    }
    this.patchRate = null;
    this.lastPoll = performance.now();
    this.setSimulationInterval(() => this.poll(), TICK_POLL_MS);
    this.onMessage(CLIENT_MESSAGE.moveIntent, (client, message) => this.onMoveIntent(client, message));
    this.onMessage(CLIENT_MESSAGE.moveTarget, (client, message) => this.onMoveTarget(client, message));
    const send = (sessionId: string, type: string, message: unknown): void => { this.clients.getById(sessionId)?.send(type, message); };
    this.media = new CallMedia(OfficeRoom.liveKit);
    this.recorder = new MeetingRecorder((rec) => this.finishMeeting(rec), journal, Date.now, OfficeRoom.lastWordsMs, this.office);
    meetings?.listeners.add(this.onNotes);
    this.calls = new CallBook(this.state, {
      send,
      grant: (sessionId, callId) => void this.grant(sessionId, callId),
      guestRooms: (sessionId) => this.sessions.get(sessionId)?.guestRooms ?? [],
      closedRooms: (sessionId) => this.sessions.get(sessionId)?.closedRooms ?? [],
      left: (callId, sessionId) => {
        if (!isScripted(sessionId)) this.media.left(callId, sessionId);
        const call = this.state.calls.get(callId);
        const userId = this.state.players.get(sessionId)?.userId;
        if (call && userId) this.recorder.left(this.recorded(call, sessionId), userId);
      },
      ended: (callId) => {
        this.media.ended(callId);
        this.recorder.ended(callId);
      },
    });
    this.chat = new ChatDesk(chat?.(this.office) ?? memoryChat(), {
      person: (sessionId) => this.chatPerson(sessionId),
      people: () => [...this.state.players.keys()].map((id) => this.chatPerson(id)).filter((p): p is ChatPerson => p !== null),
      known: async (userId) => Boolean(settings && UUID.test(userId) && (await settings`select 1 from public.people where id = ${userId} and office_id = ${this.office}`).length),
      send,
      posted: (message, by) => {
        this.cast?.wrote(message);
        if (!settings || !message.channel.startsWith("room:") || by.role === "guest") return;
        keepRoomNote(settings, message.channel.slice(5), by.userId, message.text).then((kept) => { if (kept) this.brainSoon(); }, () => undefined);
      },
    });
    const calling = new RateLimit(8, 10_000);
    const talking = new RateLimit(10, 5_000);
    const reading = new RateLimit(30, 5_000);
    const acting = new RateLimit(10, 5_000);
    this.handle(CLIENT_MESSAGE.transcriptLine, TranscriptLineSend, (c, m) => this.onLine(c, m), new RateLimit(30, 10_000)); // lines come in bursts
    this.handle(CLIENT_MESSAGE.statusSet, StatusSet, (c, m) => this.calls.setStatus(c.sessionId, m.status), acting);
    this.handle(CLIENT_MESSAGE.callStart, CallStart, (c, m) => this.calls.start(c.sessionId, m.to), calling, "That is a lot of calls. Wait a moment.");
    this.handle(CLIENT_MESSAGE.callAnswer, CallAnswer, (c, m) => this.calls.answer(c.sessionId, m.callId, m.accept));
    this.onMessage(CLIENT_MESSAGE.callLeave, (client) => this.calls.leave(client.sessionId));
    // Asked for on arrival, once the client listens: call requests, rooms, and what was said while away.
    this.onMessage(CLIENT_MESSAGE.requestsGet, (client) => {
      const player = this.state.players.get(client.sessionId);
      const pass = this.passOf(client.sessionId);
      if (!player || !pass || !reading.allow(client.sessionId)) return;
      client.send(SERVER_MESSAGE.requests, this.calls.requestsFor(player.userId));
      client.send(SERVER_MESSAGE.pass, pass);
      void this.chat.unread(client.sessionId);
    });
    this.onMessage(CLIENT_MESSAGE.onScreen, (client) => this.cast?.shown(client.sessionId));
    this.handle(CLIENT_MESSAGE.callPrivacySet, CallPrivacySet, (c, m) => this.calls.setPrivacy(c.sessionId, m.callId, m.privacy));
    this.handle(CLIENT_MESSAGE.callMedia, CallMediaAsk, (c, m) => {
      if (this.state.players.get(c.sessionId)?.callId === m.callId) void this.grant(c.sessionId, m.callId, true);
    }, calling);
    this.handle(CLIENT_MESSAGE.roomJoin, RoomJoin, (c, m) => this.calls.joinRoom(c.sessionId, m.zoneId), calling);
    this.handle(CLIENT_MESSAGE.roomAdmit, RoomAdmit, (c, m) => this.calls.admit(c.sessionId, m.zoneId, m.sessionId, m.admit));
    this.handle(CLIENT_MESSAGE.roomAccessSet, RoomAccessSet, (c, m) => this.calls.setAccess(c.sessionId, m.zoneId, m.access));
    this.handle(CLIENT_MESSAGE.requestDismiss, RequestDismiss, (c, m) => this.calls.dismissRequest(c.sessionId, m.fromUserId));
    // M4: tell everyone else to reload a client's records. Guests change no records.
    this.handle(CLIENT_MESSAGE.recordsChanged, RecordsChanged, (c, m) => {
      if (this.state.players.get(c.sessionId)?.role === "guest") return;
      this.tellTeam(SERVER_MESSAGE.recordsChanged, m, c.sessionId);
      this.brainSoon();
    }, reading);
    this.handle(CLIENT_MESSAGE.chatSend, ChatSend, (c, m) => void this.chat.post(c.sessionId, m.channel, m.text), talking, "Slow down a little: that message was not sent.");
    this.handle(CLIENT_MESSAGE.chatHistory, ChatHistoryRequest, (c, m) => void this.chat.history(c.sessionId, m.channel), reading);
    this.handle(CLIENT_MESSAGE.chatSeen, ChatSeen, (c, m) => void this.chat.seen(c.sessionId, m.channel), reading);
    // M9: sitting, emotes and looks.
    this.handle(CLIENT_MESSAGE.sit, SitDown, (c, m) => this.sit(c, m.seatId), acting);
    this.onMessage(CLIENT_MESSAGE.stand, (c) => this.standUp(c.sessionId));
    this.handle(CLIENT_MESSAGE.emote, EmotePlay, (c, m) => this.emote(c.sessionId, m.emote), acting);
    this.handle(CLIENT_MESSAGE.lookSet, LookSet, (c, m) => this.setLook(c.sessionId, m.look), acting);
    this.handle(CLIENT_MESSAGE.officeSet, OfficeSet, (c, m) => this.onOfficeSet(c, m), acting);
  }

  /**
   * Who is joining (M3): a verified sign-in, or a development name join. Refuses everyone else. It
   * runs before a room is looked for, and which office they get is decided here, from who they
   * are: whatever the page says about it is dropped.
   */
  static override async onAuth(_token: string | undefined, options: Record<string, unknown>): Promise<Identity> {
    const said = { ...options };
    delete said.office;
    const parsed = JoinOptions.safeParse(said);
    if (!parsed.success) throw new Error("invalid_message: bad join options");
    if (parsed.data.protocol !== PROTOCOL_VERSION) {
      throw new Error(`protocol_mismatch: expected ${PROTOCOL_VERSION}`);
    }
    try {
      const who = await identify(parsed.data, OfficeRoom.access);
      options.office = who.office;
      return who;
    } catch (e) {
      throw e instanceof AccessDenied ? e : new AccessDenied("could not check your sign-in");
    }
  }

  override onJoin(client: Client, _options: unknown, who: Identity): void {
    if (who.office !== this.office) throw new AccessDenied("not a member of this office"); // a room asked for by its id
    this.releaseDropped(who.userId);
    // One person, one place in the office: a second tab takes over, and the first is told why (not
    // two of the same person walking about, each ringing when they are called)
    for (const [sessionId, p] of this.state.players.entries()) {
      if (p.userId === who.userId && sessionId !== client.sessionId) this.clients.getById(sessionId)?.leave(CLOSE_ELSEWHERE, "open in another tab");
    }
    this.brainSoon(false); // records may have changed outside the office (a seed, an import)
    // M8: a reminder about promises coming due on your clients, once as you arrive.
    const { sql } = OfficeRoom.services;
    if (sql && who.role !== "guest" && UUID.test(who.userId)) {
      dueReminder(sql, who.userId, officeToday()).then(
        (text) => { if (text) client.send(SERVER_MESSAGE.notice, { text }); },
        () => undefined,
      );
    }
    if (who.demo) this.asCopy();
    this.enter(client.sessionId, who, this.freeSpawn());
    void this.cast?.refresh();
  }

  /** Somebody is in the office from now on: a person at a browser, or a scripted colleague. */
  private enter(sessionId: string, who: Identity, at: Point): void {
    const player = new PlayerState();
    player.id = sessionId;
    player.userId = who.userId;
    player.name = who.name;
    player.role = who.role;
    player.look = who.look ?? "";
    player.x = at.x;
    player.z = at.z;
    this.state.players.set(sessionId, player);
    this.sessions.set(sessionId, { guestRooms: who.guestRooms, closedRooms: who.closedRooms ?? [], roomNames: who.roomNames, route: [], inputs: new InputQueue<SimPlayer>(), moveHits: [] });
  }

  private exit(sessionId: string): void {
    this.calls.gone(sessionId);
    this.quiet.delete(sessionId);
    this.state.players.delete(sessionId);
    this.sessions.delete(sessionId);
  }

  /** This office is a visitor's copy of the demo: it has scripted colleagues, and an end. */
  private asCopy(): void {
    const { copies } = OfficeRoom.services;
    const { person } = OfficeRoom.access;
    if (this.cast || !copies || !person) return;
    this.extras = new Extras(this.state.extras);
    this.extras.start(Date.now(), this.extrasView());
    this.cast = new Cast(this.office, this.state, this.calls, {
      visitors: () => [...this.sessions.keys()].filter((id) => !isScripted(id)), // those whose connection dropped a moment ago, too
      floor: () => this.floor,
      enter: (sessionId, who, at) => this.enter(sessionId, who, at),
      exit: (sessionId) => this.exit(sessionId),
      sit: (sessionId, seatId) => {
        const seat = this.floor.seat(seatId);
        if (seat && !this.seatTaken(seat, sessionId)) this.sitDown(sessionId, seat);
      },
      walk: (sessionId, to) => {
        this.standUp(sessionId);
        this.sessions.get(sessionId)?.inputs.push({ input: { kind: "target", ...to }, seq: 0 });
      },
      say: (sessionId, callId, text) => void this.spoken(sessionId, callId, { text }),
      chat: (sessionId, channel, text) => void this.chat.post(sessionId, channel, text),
    }, copies, person, OfficeRoom.pace);
    copies.entered(this.office).then((endsAt) => {
      const left = (endsAt?.getTime() ?? 0) - Date.now();
      if (!OfficeRoom.open.has(this) || left <= 0) return;
      const warnIn = left - LAST_MINUTES * 60_000;
      if (warnIn > 0) this.timers.push(setTimeout(() => this.broadcast(SERVER_MESSAGE.notice, { text: `This demo office closes in ${LAST_MINUTES} minutes.` }), warnIn));
      this.timers.push(setTimeout(() => void this.refreshPeople(), left + 500)); // nobody belongs to it any more
    }, () => undefined);
  }

  override async onDrop(client: Client, code?: number): Promise<void> {
    if (code === CLOSE_REMOVED || code === CLOSE_ELSEWHERE) return; // taken out of the office, or there in another tab: nothing to come back to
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
    this.exit(client.sessionId);
    void this.cast?.refresh();
  }

  override onDispose(): void {
    OfficeRoom.open.delete(this);
    if (this.brainTimer) clearTimeout(this.brainTimer);
    for (const timer of this.timers) clearTimeout(timer);
    if (this.cast) {
      this.cast.close();
      OfficeRoom.services.copies?.left(this.office).catch(() => undefined);
    }
    this.recorder.endAll();
    OfficeRoom.services.meetings?.listeners.delete(this.onNotes);
    this.calls.dispose();
  }

  /** Whose rooms and channels: a person's role with the rooms the database opens or closes to them. */
  private passOf(sessionId: string): RoomPass | null {
    const player = this.state.players.get(sessionId);
    const session = this.sessions.get(sessionId);
    return player && session ? { role: player.role, guestRooms: session.guestRooms, closedRooms: session.closedRooms, roomNames: session.roomNames } : null;
  }

  private chatPerson(sessionId: string): ChatPerson | null {
    const pass = this.passOf(sessionId);
    const player = this.state.players.get(sessionId);
    return pass && player ? { ...pass, sessionId, userId: player.userId, name: player.name } : null;
  }

  /** Tell everyone who works with records (not guests). */
  private tellTeam(type: string, message: unknown, except?: string): void {
    for (const p of this.state.players.values()) if (p.role !== "guest" && p.id !== except) this.clients.getById(p.id)?.send(type, message);
  }

  /**
   * REVIEW.md S9, S10: look everyone up again. A changed role or team opens and closes rooms at
   * once, for calls and chat as well as doors; somebody who was removed is shown out.
   */
  readonly refreshPeople = oneAtATime(async (): Promise<void> => {
    const { person } = OfficeRoom.access;
    if (!person) return;
    for (const sessionId of [...this.sessions.keys()]) {
      const userId = this.state.players.get(sessionId)?.userId;
      if (!userId || !UUID.test(userId)) continue;
      const now = await person(userId).catch(() => undefined);
      const player = this.state.players.get(sessionId);
      const session = this.sessions.get(sessionId);
      const before = this.passOf(sessionId);
      if (now === undefined || !player || !session || !before) continue; // no answer, or gone meanwhile
      if (now === null || now.office !== this.office) {
        this.releaseDropped(userId);
        this.clients.getById(sessionId)?.leave(CLOSE_REMOVED, "removed from this office");
        continue;
      }
      if (player.name !== now.name) player.name = now.name;
      const after: RoomPass = { role: now.role, guestRooms: now.guestRooms, closedRooms: now.closedRooms ?? [], roomNames: now.roomNames };
      if (JSON.stringify(before) === JSON.stringify(after)) continue;
      player.role = after.role;
      session.guestRooms = after.guestRooms;
      session.closedRooms = after.closedRooms;
      session.roomNames = after.roomNames;
      this.calls.lostRooms(sessionId, ROOM_ZONES.filter((z) => canEnterRoom(before, z.id) && !canEnterRoom(after, z.id)).map((z) => z.id));
      this.clients.getById(sessionId)?.send(SERVER_MESSAGE.pass, after);
    }
    await this.cast?.refresh();
  });

  private onLine(client: Client, { callId, ...said }: TranscriptLineSend): void {
    if (this.spoken(client.sessionId, callId, said)) this.cast?.heard(callId);
  }

  /** A caption line (M5): kept for business calls, shown to the call. Returns whether it was kept. */
  private spoken(sessionId: string, callId: string, said: Omit<TranscriptLineOut, "callId">): boolean {
    const player = this.state.players.get(sessionId);
    if (!player) return false;
    const call = this.state.calls.get(callId);
    const speaker = { sessionId: player.id, userId: player.userId, name: player.name };
    const kept = call ? this.recorder.line(this.recorded(call), speaker, said) : this.recorder.lastWords(callId, speaker, said);
    const line: Said = { callId, from: sessionId, speaker: player.name, text: said.text };
    if (kept) for (const member of call?.members ?? []) this.clients.getById(member)?.send(SERVER_MESSAGE.caption, line);
    return kept;
  }

  /** A call as the recorder sees it, with somebody who is just leaving still in it. */
  private recorded(call: CallState, leaving?: string) {
    const members = [...new Set([...call.members, ...(leaving ? [leaving] : [])])]
      .map((sessionId) => ({ sessionId, userId: this.state.players.get(sessionId)?.userId ?? "" })).filter((m) => m.userId);
    return { id: call.id, place: call.place, privacy: call.privacy, members };
  }

  /** The demo office's colleagues (extras.ts): only in a visitor's copy of the demo. */
  private extras: Extras | null = null;
  private extrasView(): ExtrasView {
    return { floor: this.floor, others: (id) => this.othersThan(id), taken: (seat, id) => this.seatTaken(seat, id) };
  }

  /** M8: Ada walks to the room of a business meeting, and back to her desk after. */
  private ada!: AdaMoves;
  private stepAda(): void {
    this.ada.step(Date.now(), {
      floor: this.floor,
      calls: [...this.state.calls.values()],
      others: this.othersThan("ada"),
      taken: (seat) => this.seatTaken(seat, "ada"),
      standing: (zoneId) => [...this.state.players.values()].filter((p) => !p.seat && zoneAt(p.x, p.z)?.id === zoneId && this.state.calls.get(p.callId)?.place === zoneId).length,
    });
  }

  private brainTimer: ReturnType<typeof setTimeout> | null = null;
  private brainNews = false;
  /**
   * M7: rewrite the brain shortly after records change (coalesced), then tell every view. `news`: something changed here, so the team reloads either way;
   * without it (somebody arrived) only when the brain was written, or every arrival would make
   * every browser in the office reload for nothing.
   */
  private brainSoon(news = true): void {
    const { sql } = OfficeRoom.services;
    this.brainNews ||= news;
    if (!sql || this.brainTimer) return;
    this.brainTimer = setTimeout(() => {
      this.brainTimer = null;
      const told = this.brainNews;
      this.brainNews = false;
      syncBrain(sql, this.office).then(
        (wrote) => { if (wrote || told) this.tellTeam(SERVER_MESSAGE.brainChanged, {}); },
        () => console.warn("[brain] could not update the brain"),
      );
    }, 500);
  }

  /** About a meeting's notes, to those who were there. Not to guests: the notes are the team's (Q49). */
  private tellAttendees(rec: Recording, type: string, message: unknown): void {
    for (const p of this.state.players.values()) if (rec.attendees.has(p.userId) && p.role !== "guest") this.clients.getById(p.id)?.send(type, message);
  }

  /** A business meeting ended: its notes are written in the queue, which outlives this room. */
  private finishMeeting(rec: Recording): void {
    const { meetings } = OfficeRoom.services;
    meetings?.add(rec);
    this.tellAttendees(rec, SERVER_MESSAGE.notice, {
      text: meetings ? "The meeting ended. Its notes are being written." : "The meeting ended. Notes need the database (sign-in), so nothing was kept.",
    });
  }

  private notesReady(event: QueueEvent): void {
    if (event.rec.office !== this.office) return;
    if (event.type === "saved") {
      const { id, topics, unplaced, proposals, clients } = event.result;
      this.tellAttendees(event.rec, SERVER_MESSAGE.meetingSaved, { meetingId: id, topics, unplaced, proposals });
      for (const clientId of clients) this.tellTeam(SERVER_MESSAGE.recordsChanged, { clientId });
      this.brainSoon();
      this.cast?.noted(proposals);
      return;
    }
    this.tellAttendees(event.rec, SERVER_MESSAGE.notice, {
      text: event.type === "delayed"
        ? "The meeting notes will take a few more minutes. Nothing you said is lost."
        : "The meeting notes could not be written. What you said is kept, and will be tried again when the server restarts.",
    });
  }

  /**
   * Register a handler that only sees messages its schema accepts, from people who are here, and
   * at most so many of them; others are dropped, with `tooMany` said to the sender when given.
   */
  private handle<T>(type: string, schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, fn: (client: Client, message: T) => void, limit?: RateLimit, tooMany?: string): void {
    this.onMessage(type, (client, message) => {
      const parsed = schema.safeParse(message);
      if (!parsed.success || !this.state.players.has(client.sessionId)) return;
      if (limit && !limit.allow(`${type} ${client.sessionId}`)) {
        if (tooMany) client.send(SERVER_MESSAGE.notice, { text: tooMany });
        return;
      }
      fn(client, parsed.data);
    });
  }

  /**
   * Send a new call member their LiveKit access (or none when media is off). Never logs the token.
   * With scripted colleagues only, nobody would hear them: no microphone is opened, until they ask
   * for it or a second person comes.
   */
  private async grant(sessionId: string, callId: string, asked = false): Promise<void> {
    const client = this.clients.getById(sessionId);
    const player = this.state.players.get(sessionId);
    if (!client || !player) return;
    const others = [...(this.state.calls.get(callId)?.members ?? [])].filter((id) => id !== sessionId);
    const people = others.filter((id) => !isScripted(id));
    if (!asked && others.length && !people.length) {
      this.quiet.set(sessionId, callId);
      return void client.send(SERVER_MESSAGE.token, { callId, url: null, token: null, quiet: true });
    }
    this.quiet.delete(sessionId);
    for (const id of people) if (this.quiet.get(id) === callId) void this.grant(id, callId, true);
    const access = await this.media.grant(callId, sessionId, player.name);
    if (player.callId !== callId) return; // left again while the token was minted
    client.send(SERVER_MESSAGE.token, { callId, url: access?.url ?? null, token: access?.token ?? null });
  }

  private onMoveIntent(client: Client, message: unknown): void {
    const session = this.sessions.get(client.sessionId);
    const parsed = MoveIntent.safeParse(message);
    if (!session || !parsed.success || !this.withinRate(session)) return;
    const { seq, dx, dz } = parsed.data;
    if (dx || dz) this.standUp(client.sessionId);
    session.inputs.push({ input: { kind: "intent", dx, dz }, seq });
  }

  private onMoveTarget(client: Client, message: unknown): void {
    const session = this.sessions.get(client.sessionId);
    const parsed = MoveTarget.safeParse(message);
    if (!session || !parsed.success || !this.withinRate(session)) return;
    if (!this.floor.walk.isWalkable(parsed.data.x, parsed.data.z)) return;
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
    this.extras?.step(Date.now(), this.extrasView());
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
    if (session.onFeet && Date.now() < session.onFeet) return; // still getting up: moves wait
    const sim: SimPlayer = {
      x: player.x,
      z: player.z,
      facing: player.facing,
      pose: player.pose,
      speed: player.speed,
      route: session.route,
      held: session.held,
    };
    const move = session.inputs.next({ ...sim, route: [...sim.route] });
    if (move.kind === "ack") {
      player.lastSeq = move.seq;
      return;
    }
    if (move.kind === "apply") {
      if (move.restore) Object.assign(sim, move.restore, { route: [...move.restore.route] });
      stepPlayer(sim, move.input, TICK_DT, this.floor.walk, others);
      player.lastSeq = move.seq;
    } else {
      stepPlayer(sim, move.kind === "hold" ? move.input : null, TICK_DT, this.floor.walk, others);
    }
    player.x = sim.x;
    player.z = sim.z;
    player.facing = sim.facing;
    player.pose = sim.pose;
    player.speed = sim.speed;
    session.route = sim.route;
    session.held = sim.held;
    if (sim.speed > 0 && player.emote) player.emote = "";   // walking off ends it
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
    const { sql } = OfficeRoom.services;
    if (sql) {
      const by = UUID.test(player.userId) ? player.userId : null;
      sql`update public.office_settings set layout = ${this.state.layout}, theme = ${this.state.theme}, updated_by = ${by}, updated_at = now() where office_id = ${this.office}`.catch(() => undefined);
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
    if (next.layout && isLayoutId(next.layout) && next.layout !== this.state.layout) {
      this.state.layout = next.layout;
      this.floor = floorOf(next.layout);
      for (const [id, p] of this.state.players.entries()) {
        p.seat = "";
        p.action = "";
        if (!this.floor.walk.isWalkable(p.x, p.z)) {
          const free = this.floor.walk.nearestWalkable({ x: p.x, z: p.z }, 3) ?? this.floor.spawn;
          p.x = free.x;
          p.z = free.z;
        }
        const session = this.sessions.get(id);
        if (session) {
          session.route = [];
          session.inputs = new InputQueue<SimPlayer>();
        }
      }
      this.ada.moved(this.floor);
      this.extras?.moved(Date.now(), this.extrasView());
      this.cast?.moved();
      changed = true;
    }
    return changed;
  }

  /** M9: on your feet, sit down in a seat beside you, if it is free. At a keyboard that means typing. */
  private sit(client: Client, seatId: string): void {
    const player = this.state.players.get(client.sessionId);
    const seat = this.floor.seat(seatId);
    if (!player || !seat || player.seat) return;
    if (this.seatTaken(seat, player.id)) return void client.send(SERVER_MESSAGE.notice, { text: "Someone is sitting there." });
    if (walkToSeat(player, seat, this.floor.walk) <= SIT_FROM) this.sitDown(player.id, seat);
  }

  private seatTaken(seat: Seat, except: string): boolean {
    if (except !== "ada" && this.state.ada.seat === seat.id) return true;
    if (this.extras?.sitsIn(seat.id, except)) return true;
    return [...this.state.players.values()].some((p) => p.id !== except && p.seat === seat.id);
  }

  private sitDown(sessionId: string, seat: Seat): void {
    const player = this.state.players.get(sessionId);
    const session = this.sessions.get(sessionId);
    if (!player || !session) return;
    const from = { x: player.x, z: player.z }, at = Date.now();
    session.sat = { seat, at, from, busy: at + 1000 * seatedIn(seat, from) };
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

  /** M9: get up from a seat to its stand-up spot. That takes a moment, in which nobody walks yet. */
  private standUp(sessionId: string): void {
    const player = this.state.players.get(sessionId);
    const session = this.sessions.get(sessionId);
    if (!player?.seat) return;
    const seat = this.floor.seat(player.seat);
    if (seat) {
      player.x = seat.out.x;
      player.z = seat.out.z;
      if (session?.sat) {
        session.onFeet = Date.now() + 1000 * onFeetIn(seat, session.sat.from, (Date.now() - session.sat.at) / 1000);
        session.sat.busy = Date.now() + 1000 * upIn(seat);
      }
    }
    player.seat = "";
    player.action = "";
    player.emote = "";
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
    const { sql } = OfficeRoom.services;
    if (sql && UUID.test(player.userId)) {
      sql`update public.people set look = ${sql.json(look)} where id = ${player.userId}`.catch(() => undefined);
    }
  }

  /** Whom to walk round: everybody on their feet, chairs being pulled out or pushed in, and Ada. */
  private othersThan(id: string): Point[] {
    const now = Date.now(), others: Point[] = [];
    if (id !== "ada") {
      const { ada } = this.state, chair = this.ada.busy(now);
      if (chair) others.push(busySpot(chair));
      if (!ada.seat) others.push({ x: ada.x, z: ada.z });
    }
    for (const one of this.extras?.where(now) ?? []) {
      if (one.id === id) continue;
      if (one.chair) others.push(busySpot(one.chair));
      if (!one.seated) others.push(one.at);
    }
    for (const [otherId, p] of this.state.players.entries()) {
      if (otherId === id) continue;
      const sat = this.sessions.get(otherId)?.sat;
      if (sat && now < sat.busy) others.push(busySpot(sat.seat));
      if (!p.seat && inTheWay(p.pose)) others.push({ x: p.x, z: p.z });
    }
    return others;
  }

  /** Where people come in, or the nearest walkable point beside it nobody stands on. */
  private freeSpawn(): Point {
    const taken = (p: Point) =>
      [...this.state.players.values()].some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 0.6);
    const spawn = this.cast ? arrival(this.floor) : this.floor.spawn;
    if (!taken(spawn)) return spawn;
    for (let ring = 1; ring <= 6; ring += 1) {
      for (let k = 0; k < 8 * ring; k += 1) {
        const a = (k / (8 * ring)) * Math.PI * 2;
        const p = { x: spawn.x + Math.cos(a) * 0.7 * ring, z: spawn.z + Math.sin(a) * 0.7 * ring };
        if (this.floor.walk.isWalkable(p.x, p.z) && !taken(p)) return p;
      }
    }
    return spawn;
  }
}
