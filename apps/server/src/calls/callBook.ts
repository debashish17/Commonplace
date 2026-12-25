import { randomUUID } from "node:crypto";
import {
  DEFAULT_ROOM_ACCESS,
  RING_SECONDS,
  ROOM_ZONES,
  SERVER_MESSAGE,
  callKindFor,
  canCallPerson,
  canEnterRoom,
  canSetPrivacy,
  defaultPrivacy,
  isRoomZone,
  presenceOf,
  ringDecision,
  zoneAt,
  type CallRequest,
  type Privacy,
  type RoomAccess,
  type RoomPass,
  type Status,
} from "@office/shared";
import { CallState, type OfficeState, type PlayerState } from "../room/schema.js";

/** How the book reaches people; the room implements it over Colyseus, tests with a recorder. */
export interface CallIo {
  send(sessionId: string, type: string, message: unknown): void;
  /** Hand a member their media access for the call (LiveKit token, or none when off). */
  grant(sessionId: string, callId: string): void;
  /** The rooms a guest is invited to (M3); empty for everyone else. */
  guestRooms(sessionId: string): readonly string[];
  /** The rooms of private clients this person may not see (Q48). */
  closedRooms?(sessionId: string): readonly string[];
  /** Someone left a call (its media lets them go), and a call ended (so does the recorder). */
  left?(callId: string, sessionId: string): void;
  ended?(callId: string): void;
}

type Ring = { callee: string; caller: string; timer: ReturnType<typeof setTimeout> };

export const roomCallId = (zoneId: string): string => `room-${zoneId}`;

/**
 * Who is in which call (Q7, Q7a, Q9, Q47). The synced state holds calls and each player's
 * callId; rings, call requests and knocks are sent to the people concerned only.
 * - Ringing: an available person rings; busy or talking turns into a call request; DND takes
 *   messages only. A ring nobody answers in RING_SECONDS becomes a request. Nobody can force a call.
 * - A third person turns a call into a meeting; a room call is always a meeting.
 * - A floor call ends when one person is left with nobody ringing; a room call when empty.
 * - Rooms: open lets you in, knock asks the people inside, locked refuses (invite only).
 */
export class CallBook {
  private readonly rings = new Map<string, Ring[]>(); // by call id
  private readonly requests = new Map<string, CallRequest[]>(); // by callee user id
  private readonly knocks = new Map<string, Map<string, string>>(); // zone id -> session -> name

  constructor(
    private readonly state: OfficeState,
    private readonly io: CallIo,
    private readonly ringMs = RING_SECONDS * 1000,
  ) {
    for (const zone of ROOM_ZONES) state.access.set(zone.id, DEFAULT_ROOM_ACCESS);
  }

  setStatus(sessionId: string, status: Status): void {
    const player = this.player(sessionId);
    if (player) player.status = status;
  }

  /** Ring `to`, or from inside a call invite them into it. */
  start(fromId: string, toId: string): void {
    const from = this.player(fromId);
    const to = this.player(toId);
    if (!from || !to || fromId === toId) return;
    if (from.callId && from.callId === to.callId) return;
    const toCall = to.callId ? this.state.calls.get(to.callId) : undefined;
    // Q47: guests call only people inside a room they are invited to.
    const toRoom = toCall?.place || zoneAt(to.x, to.z)?.id || null;
    if (!canCallPerson(this.pass(from), toRoom)) {
      this.notice(fromId, "As a guest you can call people in the rooms you're invited to.");
      return;
    }
    const decision = ringDecision(presenceOf(to.status, toCall?.kind ?? null));
    if (decision === "message_only") {
      this.notice(fromId, `${to.name} is on do not disturb. Send a message instead.`);
      return;
    }
    if (decision === "request") {
      this.addRequest(to, from);
      this.notice(fromId, `${to.name} is busy. They'll see your call request.`);
      return;
    }
    if (this.isRinging(toId)) {
      this.notice(fromId, `${to.name} is already being called.`);
      return;
    }
    const call = from.callId ? this.state.calls.get(from.callId) : this.create("", fromId);
    if (!call) return;
    if (!from.callId) this.join(call, from);
    const timer = setTimeout(() => this.ringOut(call.id, toId), this.ringMs);
    timer.unref?.();
    this.rings.set(call.id, [...(this.rings.get(call.id) ?? []), { callee: toId, caller: fromId, timer }]);
    this.io.send(toId, SERVER_MESSAGE.ring, { callId: call.id, fromSession: fromId, fromName: from.name });
  }

  answer(sessionId: string, callId: string, accept: boolean): void {
    const ring = this.takeRing(callId, sessionId);
    const call = this.state.calls.get(callId);
    const player = this.player(sessionId);
    if (!ring || !call || !player) return;
    if (accept) {
      if (player.callId) this.leave(sessionId);
      this.join(call, player);
      this.clearRequest(player.userId, this.player(ring.caller)?.userId);
    } else {
      for (const member of call.members) this.notice(member, `${player.name} declined.`);
      this.endIfDone(call);
    }
  }

  leave(sessionId: string): void {
    const player = this.player(sessionId);
    if (!player?.callId) return;
    const call = this.state.calls.get(player.callId);
    player.callId = "";
    if (!call) return;
    const at = call.members.indexOf(sessionId);
    if (at >= 0) call.members.splice(at, 1);
    this.io.left?.(call.id, sessionId);
    // Rings this person started stop with them.
    for (const ring of this.rings.get(call.id) ?? []) {
      if (ring.caller === sessionId) this.cancelRing(call.id, ring.callee);
    }
    if (call.place) this.dropKnocksIfEmpty(call);
    this.refreshKind(call);
    this.endIfDone(call);
  }

  /** A person left the office: out of their call, their rings and knocks. */
  gone(sessionId: string): void {
    this.leave(sessionId);
    for (const [callId, rings] of this.rings) {
      for (const ring of rings) if (ring.callee === sessionId) this.cancelRing(callId, sessionId);
    }
    for (const [zoneId, waiting] of this.knocks) {
      if (waiting.delete(sessionId)) this.tellRoom(zoneId, SERVER_MESSAGE.knockEnded, { zoneId, sessionId });
    }
  }

  setPrivacy(sessionId: string, callId: string, privacy: Privacy): void {
    const call = this.state.calls.get(callId);
    if (!call || !call.members.includes(sessionId)) return;
    if (!canSetPrivacy(call.startedBy === sessionId, privacy)) {
      this.notice(sessionId, "Only the person who started the call can make it business.");
      return;
    }
    call.privacy = privacy;
  }

  /** Join a room's call, knock on it, or be refused by a locked door. */
  joinRoom(sessionId: string, zoneId: string): void {
    const player = this.player(sessionId);
    if (!player || !isRoomZone(zoneId)) return;
    if (!canEnterRoom(this.pass(player), zoneId)) {
      this.notice(sessionId, player.role === "guest" ? "As a guest you can join only the rooms you're invited to." : "This room belongs to a private client you are not on.");
      return;
    }
    const id = roomCallId(zoneId);
    if (player.callId === id) return;
    const call = this.state.calls.get(id);
    const access = (this.state.access.get(zoneId) ?? DEFAULT_ROOM_ACCESS) as RoomAccess;
    if (call && call.members.length > 0 && access !== "open") {
      if (access === "locked") {
        this.notice(sessionId, "This room is locked. Someone inside can invite you.");
        return;
      }
      const waiting = this.knocks.get(zoneId) ?? new Map<string, string>();
      this.knocks.set(zoneId, waiting);
      if (waiting.has(sessionId)) return;
      waiting.set(sessionId, player.name);
      this.tellRoom(zoneId, SERVER_MESSAGE.knock, { zoneId, sessionId, name: player.name });
      this.notice(sessionId, "Knocked. Someone inside will let you in.");
      return;
    }
    if (player.callId) this.leave(sessionId);
    this.join(call ?? this.create(zoneId, sessionId, id), player);
  }

  admit(bySessionId: string, zoneId: string, sessionId: string, admit: boolean): void {
    const call = this.state.calls.get(roomCallId(zoneId));
    if (!call?.members.includes(bySessionId)) return;
    const waiting = this.knocks.get(zoneId);
    if (!waiting?.delete(sessionId)) return;
    this.tellRoom(zoneId, SERVER_MESSAGE.knockEnded, { zoneId, sessionId });
    const player = this.player(sessionId);
    if (!player) return;
    if (admit) {
      if (player.callId) this.leave(sessionId);
      this.join(call, player);
    } else {
      this.notice(sessionId, "Not this time: the room didn't let you in.");
    }
  }

  /** Change a room's door; only someone in the room's call may. */
  setAccess(sessionId: string, zoneId: string, access: RoomAccess): void {
    const call = this.state.calls.get(roomCallId(zoneId));
    if (!isRoomZone(zoneId) || !call?.members.includes(sessionId)) return;
    this.state.access.set(zoneId, access);
  }

  /** These rooms just closed to someone who is here (S9): out of their call, and off their doors. */
  lostRooms(sessionId: string, zoneIds: readonly string[]): void {
    const player = this.player(sessionId);
    const place = player?.callId ? this.state.calls.get(player.callId)?.place : undefined;
    if (place && zoneIds.includes(place)) {
      this.leave(sessionId);
      this.notice(sessionId, "You no longer have access to this room.");
    }
    for (const zoneId of zoneIds) {
      if (this.knocks.get(zoneId)?.delete(sessionId)) this.tellRoom(zoneId, SERVER_MESSAGE.knockEnded, { zoneId, sessionId });
    }
  }

  requestsFor(userId: string): CallRequest[] {
    return this.requests.get(userId) ?? [];
  }

  dismissRequest(sessionId: string, fromUserId: string): void {
    const player = this.player(sessionId);
    if (player) this.clearRequest(player.userId, fromUserId);
  }

  /** Stop every ring timer (the room is closing). */
  dispose(): void {
    for (const rings of this.rings.values()) for (const ring of rings) clearTimeout(ring.timer);
    this.rings.clear();
  }

  private create(place: string, startedBy: string, id: string = randomUUID()): CallState {
    const call = new CallState();
    call.id = id;
    call.place = place;
    call.privacy = defaultPrivacy(place || null);
    call.kind = callKindFor(place || null, 0);
    call.startedBy = startedBy;
    this.state.calls.set(id, call);
    return call;
  }

  private join(call: CallState, player: PlayerState): void {
    if (!call.members.includes(player.id)) call.members.push(player.id);
    player.callId = call.id;
    this.refreshKind(call);
    this.io.grant(player.id, call.id);
  }

  private refreshKind(call: CallState): void {
    const kind = callKindFor(call.place || null, call.members.length);
    // Once a meeting, a call stays one when people leave.
    if (call.kind !== "meeting") call.kind = kind;
  }

  private endIfDone(call: CallState): void {
    const ringing = (this.rings.get(call.id) ?? []).length > 0;
    if (call.members.length === 0 || (!call.place && call.members.length === 1 && !ringing)) {
      for (const member of [...call.members]) {
        const p = this.player(member);
        if (p) p.callId = "";
        this.io.left?.(call.id, member);
      }
      for (const ring of this.rings.get(call.id) ?? []) this.cancelRing(call.id, ring.callee);
      this.state.calls.delete(call.id);
      this.io.ended?.(call.id);
    }
  }

  private ringOut(callId: string, calleeId: string): void {
    const ring = this.takeRing(callId, calleeId);
    if (!ring) return;
    const callee = this.player(calleeId);
    const caller = this.player(ring.caller);
    if (callee && caller) {
      this.addRequest(callee, caller);
      this.notice(ring.caller, `${callee.name} didn't answer. They'll see your call request.`);
    }
    const call = this.state.calls.get(callId);
    if (call) this.endIfDone(call);
  }

  private takeRing(callId: string, calleeId: string): Ring | null {
    const rings = this.rings.get(callId) ?? [];
    const ring = rings.find((r) => r.callee === calleeId);
    if (!ring) return null;
    clearTimeout(ring.timer);
    const rest = rings.filter((r) => r !== ring);
    if (rest.length) this.rings.set(callId, rest);
    else this.rings.delete(callId);
    this.io.send(calleeId, SERVER_MESSAGE.ringEnded, { callId });
    return ring;
  }

  private cancelRing(callId: string, calleeId: string): void {
    this.takeRing(callId, calleeId);
  }

  private isRinging(sessionId: string): boolean {
    for (const rings of this.rings.values()) if (rings.some((r) => r.callee === sessionId)) return true;
    return false;
  }

  private addRequest(to: PlayerState, from: PlayerState): void {
    const list = this.requestsFor(to.userId).filter((r) => r.fromUserId !== from.userId);
    list.unshift({ fromUserId: from.userId, fromSession: from.id, fromName: from.name, at: Date.now() });
    this.requests.set(to.userId, list.slice(0, 20));
    this.sendRequests(to.userId);
  }

  private clearRequest(userId: string, fromUserId: string | undefined): void {
    if (!fromUserId) return;
    const list = this.requestsFor(userId);
    const rest = list.filter((r) => r.fromUserId !== fromUserId);
    if (rest.length === list.length) return;
    this.requests.set(userId, rest);
    this.sendRequests(userId);
  }

  private sendRequests(userId: string): void {
    for (const p of this.state.players.values()) {
      if (p.userId === userId) this.io.send(p.id, SERVER_MESSAGE.requests, this.requestsFor(userId));
    }
  }

  private dropKnocksIfEmpty(call: CallState): void {
    if (call.members.length > 0) return;
    const waiting = this.knocks.get(call.place);
    if (!waiting) return;
    this.knocks.delete(call.place);
    // Nobody is left to answer: the knockers may walk in now.
    for (const sessionId of waiting.keys()) this.notice(sessionId, "The room is empty now; you can join.");
  }

  private tellRoom(zoneId: string, type: string, message: unknown): void {
    const call = this.state.calls.get(roomCallId(zoneId));
    for (const member of call?.members ?? []) this.io.send(member, type, message);
  }

  private notice(sessionId: string, text: string): void {
    this.io.send(sessionId, SERVER_MESSAGE.notice, { text });
  }

  private pass(player: PlayerState): RoomPass {
    return { role: player.role, guestRooms: this.io.guestRooms(player.id), closedRooms: this.io.closedRooms?.(player.id) ?? [] };
  }

  private player(sessionId: string): PlayerState | undefined {
    return this.state.players.get(sessionId);
  }
}
