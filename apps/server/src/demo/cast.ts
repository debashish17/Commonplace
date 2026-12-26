import { DEFAULT_ROOM_ACCESS, SIT_FROM, ZONES, dmPeer, scriptedId, zoneAt, type ChatMessage, type Floor, type Point, type Seat } from "@office/shared";
import type { Identity, PersonLookup } from "../access/identity.js";
import { faultOf } from "../ask/pipeline.js";
import { roomCallId, type CallBook } from "../calls/callBook.js";
import { officeToday } from "../clock.js";
import type { OfficeState, PlayerState } from "../room/schema.js";
import { oneAtATime } from "../sync.js";
import { daysFrom } from "./content.js";
import type { Copy, DemoCopies } from "./copies.js";
import { notesAreIn, reply, script, type Colleague } from "./script.js";

/**
 * Theo and Priya, for a visitor who tries the demo alone: people in the room without a browser.
 * They hold one meeting with the visitor (demo/script.ts), and work at their desks otherwise.
 * What comes of it is real: Ada's notes, the proposals, every answer. Whoever plays one of them,
 * a friend or the visitor, takes that one's place, and then there is no scripted meeting.
 */
export const MEETING_ROOM = "acme_room";
const COLLEAGUES: readonly Colleague[] = ["lead", "member"];
type Place = "table" | "desk";

/** Visitors arrive outside the meeting room, not at the front door: they see who is waiting for them. */
export function arrival(floor: Floor): Point {
  const room = ZONES.find((z) => z.id === MEETING_ROOM)!;
  return floor.walk.nearestWalkable({ x: room.x + room.w / 2, z: room.z + room.d + 1.9 }, 3) ?? floor.spawn;
}
/** After the office shows on the visitor's screen; long enough to look round first. */
const RING_AFTER_MS = 6000;
const ANSWER_WITHIN_MS = 40_000;
/** How long a line is up before the next: read at an easy pace. */
const readingMs = (text: string): number => 1200 + 45 * text.length;
/** They look at the clock this often. */
const STEP_MS = 100;

/** What they can do in the office; the room does it (room/office.room.ts). */
export interface CastIo {
  /** Session ids of the real people. */
  visitors(): string[];
  floor(): Floor;
  enter(sessionId: string, who: Identity, at: Point): void;
  exit(sessionId: string): void;
  sit(sessionId: string, seatId: string): void;
  walk(sessionId: string, to: Point): void;
  say(sessionId: string, callId: string, text: string): void;
  chat(sessionId: string, channel: string, text: string): void;
}

export class Cast {
  private closed = false;
  /** Who of the visitors has the office on their screen, by session id. */
  private readonly ready = new Set<string>();
  /** Where each of the two should be, at the meeting table or their desk, and the seat they picked there. */
  private readonly place = new Map<string, Place>();
  private readonly seat = new Map<string, string>();
  private meeting: Promise<void> | null = null;
  private rang = false;
  /** Called with whatever a visitor says in the meeting. */
  private onAnswer: (() => void) | null = null;
  private notesDue = false;
  private readonly replied = new Set<string>();

  /** `pace`: how long everything takes, as a share of the real time (tests). */
  constructor(
    private readonly office: string,
    private readonly state: OfficeState,
    private readonly calls: CallBook,
    private readonly io: CastIo,
    private readonly copies: Pick<DemoCopies, "get" | "met">,
    private readonly person: PersonLookup,
    private readonly pace = 1,
  ) {}

  /** People came, left or changed: step in for those nobody plays, and out for those somebody does. */
  readonly refresh = oneAtATime(async (): Promise<void> => {
    const copy = await this.copies.get(this.office);
    if (!copy || this.closed) return;
    const met = this.meeting !== null || (await this.copies.met(this.office));
    const played = (key: string) => {
      const id = copy.people.find((p) => p.key === key)?.id;
      return id !== undefined && this.sessionOf(id) !== null;
    };
    const both = COLLEAGUES.every((key) => copy.people.some((p) => p.key === key) && !played(key));
    const meet = both && !met && played("admin") && !this.state.calls.has(roomCallId(MEETING_ROOM));
    for (const key of COLLEAGUES) {
      const id = scriptedId(key);
      const person = copy.people.find((p) => p.key === key);
      const who = person && !played(key) && !this.state.players.has(id) ? await this.person(person.id) : null;
      if (this.closed) return;
      if (!person || played(key)) this.exit(id);
      else if (who && !this.state.players.has(id)) {
        this.place.set(id, meet ? "table" : "desk");
        const seat = this.seatFor(id);
        this.io.enter(id, { userId: person.id, ...who }, seat?.out ?? this.io.floor().spawn);
        this.calls.setStatus(id, "dnd"); // nobody answers their phone: a message gets an answer
        if (seat) this.io.sit(id, seat.id);
      }
    }
    if (meet && !this.meeting) this.meeting = this.meet(copy).catch((e: unknown) => console.warn("[demo] the scripted meeting broke off:", faultOf(e))).finally(() => { this.meeting = null; });
  });

  /** The office is on somebody's screen. */
  shown(sessionId: string): void {
    this.ready.add(sessionId);
  }

  /** A visitor said something in a call. */
  heard(callId: string): void {
    if (callId === roomCallId(MEETING_ROOM)) this.onAnswer?.();
  }

  /** The notes of a meeting are saved: Theo says so to the team, when it was theirs. */
  noted(proposals: number): void {
    if (!this.notesDue) return;
    this.notesDue = false;
    if (this.state.players.has(scriptedId("lead"))) this.io.chat(scriptedId("lead"), "office", notesAreIn(proposals));
  }

  /** A message was sent. One to them gets an honest answer, once. */
  wrote(message: ChatMessage): void {
    const to = [...this.state.players.values()].find((p) => p.userId === dmPeer(message.channel, message.fromUserId));
    if (!to || !this.place.has(to.id) || this.replied.has(message.channel)) return;
    this.replied.add(message.channel);
    void this.wait(1500, () => this.state.players.has(to.id)).then((still) => { if (still) this.io.chat(to.id, message.channel, reply(to.name.split(" ")[0])); });
  }

  /** The furniture moved, and everybody stood up. */
  moved(): void {
    for (const id of this.place.keys()) {
      const seat = this.seatFor(id);
      if (seat) this.io.sit(id, seat.id);
    }
  }

  close(): void {
    this.closed = true;
  }

  private async meet(copy: Copy): Promise<void> {
    const [theo, priya] = COLLEAGUES.map(scriptedId);
    const visitor = copy.people.find((p) => p.key === "admin")!;
    const callId = roomCallId(MEETING_ROOM);
    const maya = () => this.sessionOf(visitor.id);
    const inCall = (id: string | null) => id !== null && this.state.players.get(id)?.callId === callId;
    for (const id of [theo, priya]) if (this.place.get(id) === "desk") void this.go(id, "table");
    this.calls.joinRoom(theo, MEETING_ROOM);
    this.calls.setAccess(theo, MEETING_ROOM, "open"); // the visitor walks in, too
    this.calls.joinRoom(priya, MEETING_ROOM);
    const waiting = () => maya() !== null && inCall(theo) && inCall(priya);
    const lines = script(daysFrom(officeToday(copy.startedAt)), visitor.name.split(" ")[0]);
    let last = "";
    const say = (line: { by: Colleague; text: string }) => {
      last = line.text;
      this.notesDue = true;
      this.io.say(scriptedId(line.by), callId, line.text);
    };
    try {
      if (!(await this.until(() => { const id = maya(); return inCall(id) || (id !== null && this.ready.has(id)); }, waiting))) return;
      if (!this.rang && !inCall(maya())) await this.wait(RING_AFTER_MS, waiting);
      // Once by themselves, and again whenever the visitor asks to be called.
      const asked = () => this.calls.requestsFor(this.state.players.get(theo)?.userId ?? "").some((r) => r.fromUserId === visitor.id);
      while (!inCall(maya())) {
        if (!waiting()) return;
        if (!this.rang || asked()) {
          this.rang = true;
          this.calls.dismissRequest(theo, visitor.id);
          this.calls.start(theo, maya()!);
        }
        if (!(await this.until(() => inCall(maya()) || asked(), waiting))) return;
      }
      const on = () => waiting() && inCall(maya());
      for (const line of lines.opening) {
        if (!(await this.wait(last ? readingMs(last) : 1500, on))) return;
        say(line);
      }
      if (!(await this.wait(readingMs(last), on))) return;
      say(lines.question);
      const answered = await this.answer(on);
      if (!on()) return;
      say(answered ? lines.answered : lines.unanswered);
      if (!(await this.wait(readingMs(last), on))) return;
      say(lines.closing);
      await this.wait(readingMs(last), on);
    } finally {
      if (!this.closed) {
        for (const id of [theo, priya]) this.calls.setAccess(id, MEETING_ROOM, DEFAULT_ROOM_ACCESS);
        for (const id of [theo, priya]) {
          this.calls.leave(id);
          void this.go(id, "desk");
        }
      }
    }
  }

  /** Whether the visitor said something, while there is a meeting; they get a moment to say more. */
  private async answer(on: () => boolean): Promise<boolean> {
    let answered = false;
    this.onAnswer = () => { answered = true; };
    await this.until(() => answered, on, ANSWER_WITHIN_MS);
    this.onAnswer = null;
    return answered && this.wait(2000, on);
  }

  /** Walks there and sits down, unless they are sent elsewhere meanwhile. */
  private async go(id: string, to: Place): Promise<void> {
    if (!this.place.has(id)) return; // not here any more
    this.place.set(id, to);
    const seat = this.seatFor(id);
    if (!seat) return;
    this.io.walk(id, seat.out);
    const still = () => this.place.get(id) === to;
    const walked = Date.now() + 30_000; // from anywhere on the floor
    await this.until(() => {
      const p = this.state.players.get(id)!, left = Math.hypot(p.x - seat.out.x, p.z - seat.out.z);
      return Date.now() > walked || left < 0.1 || (p.speed === 0 && left < SIT_FROM); // somebody may stand in the way
    }, still);
    if (still() && !this.closed) this.io.sit(id, seat.id);
  }

  private exit(id: string): void {
    this.place.delete(id);
    this.seat.delete(id);
    if (this.state.players.has(id)) this.io.exit(id);
  }

  /** A free chair at the meeting table, or a free desk near its room, the same one every time. */
  private seatFor(id: string): Seat | undefined {
    const taken = new Set([...this.seat].filter(([who]) => who !== id).map(([, seat]) => seat)); // or on their way there
    for (const p of this.state.players.values()) if (p.id !== id) taken.add(p.seat);
    taken.add(this.state.ada.seat);
    for (const extra of this.state.extras.values()) taken.add(extra.seat); // the demo's colleagues (room/extras.ts)
    const free = (zone: string, kind: Seat["kind"]) => this.io.floor().seats.filter((s) => s.kind === kind && zoneAt(s.x, s.z)?.id === zone && !taken.has(s.id));
    // The far side of the table first: from there they face the camera.
    const [seat] = this.place.get(id) === "table" ? free(MEETING_ROOM, "chair").sort((a, b) => a.x + a.z - b.x - b.z) : free("team_success", "desk");
    if (seat) this.seat.set(id, seat.id);
    return seat;
  }

  /** The session of a real person. */
  private sessionOf(userId: string): string | null {
    return this.io.visitors().find((id) => (this.state.players.get(id) as PlayerState | undefined)?.userId === userId) ?? null;
  }

  /** Waits `ms`; false as soon as it stops making sense. */
  private async wait(ms: number, still: () => boolean): Promise<boolean> {
    await this.until(() => false, still, ms);
    return still() && !this.closed;
  }

  /** Waits for something to be so; false when it stops making sense, or takes too long. */
  private async until(so: () => boolean, still: () => boolean, withinMs = Infinity): Promise<boolean> {
    const end = Date.now() + withinMs * this.pace;
    while (!this.closed && still()) {
      if (so()) return true;
      const left = end - Date.now();
      if (left <= 0) return false;
      await new Promise((next) => setTimeout(next, Math.min(STEP_MS, left)));
    }
    return false;
  }
}
