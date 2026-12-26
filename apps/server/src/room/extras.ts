import type { MapSchema } from "@colyseus/schema";
import { ADA_BODY, BODIES, TICK_DT, ZONES, onFeetIn, planWalk, seatedIn, stepAda, upIn, zoneAt, type Floor, type Point, type Seat } from "@office/shared";
import { ExtraState } from "./schema.js";

/**
 * Colleagues of the demo office: nobody's player, nobody's record, run here like Ada. They work at
 * their desks, get up now and then for a break on a sofa or at the café, and come back. Only a
 * visitor's copy of the demo has them (room/office.room.ts), never a team's own office. Their seats
 * count as taken, like anybody's; they walk round people, and people round them.
 */

/** What they need to know of the office to move about in it. */
export type ExtrasView = {
  floor: Floor;
  /** Whom one of them walks round. */
  others: (id: string) => readonly Point[];
  /** Is the seat somebody else's (not this one's)? */
  taken: (seat: Seat, id: string) => boolean;
};

const CREW = ["Lena", "Omar", "Ines", "Kofi"];
/** Seconds at a desk, and on a break: from, to. */
const AT_DESK = [70, 140] as const, ON_BREAK = [25, 50] as const;
/** Where a break is had. */
const BREAK_ZONES = new Set(["cafe", "tea_point", "breakout", "window_lounge", "library", "quiet_corner"]);
/** The desks are the teams'. */
// not team_success: Theo and Priya work there (demo/cast.ts), and somebody sitting at the desk they
// were walking to would leave them standing
const DESK_ZONES = new Set(ZONES.filter((z) => z.id.startsWith("team_") && z.id !== "team_success").map((z) => z.id));

const between = ([lo, hi]: readonly [number, number], random: () => number) => (lo + (hi - lo) * random()) * 1000;

class Colleague {
  private seat: Seat | null = null;
  private path: Point[] = [];
  private held: number | undefined;
  private sat: { seat: Seat; at: number; from: Point; busy: number } | null = null;
  private onFeet = 0;
  private until = 0;

  constructor(readonly state: ExtraState, private readonly random: () => number) {}

  /** The chair they are getting onto or off, while others walk round it. */
  busy(now: number): Seat | null {
    return this.sat && now < this.sat.busy ? this.sat.seat : null;
  }

  /** At work when the office opens, at a free desk. */
  start(now: number, view: ExtrasView): void {
    const desk = this.pick(view, "desk");
    if (desk) this.settle(desk, now, desk.out, true);
    else Object.assign(this.state, view.floor.spawn);
  }

  /** The furniture moved: everybody stood up. */
  moved(now: number, view: ExtrasView): void {
    Object.assign(this.state, view.floor.walk.nearestWalkable({ x: this.state.x, z: this.state.z }, 3) ?? view.floor.spawn, { seat: "", speed: 0 });
    this.sat = null;
    this.onFeet = 0;
    this.path = [];
    this.start(now, view);
  }

  step(now: number, view: ExtrasView): void {
    const { state } = this;
    if (state.seat) {
      if (now >= this.until) this.setOff(now, view);
      return;
    }
    if (now < this.onFeet) return;
    if (!this.path.length) return this.setOff(now, view);   // nowhere to go: try again
    if (this.seat && view.taken(this.seat, state.id)) return this.setOff(now, view, state.activity === "desk" ? "desk" : "break");   // somebody was quicker
    const next = stepAda({ x: state.x, z: state.z, facing: state.facing, speed: state.speed, path: this.path, held: this.held }, TICK_DT, view.floor.walk, view.others(state.id));
    this.path = next.path;
    this.held = next.held;
    Object.assign(state, { x: next.x, z: next.z, facing: next.facing, speed: next.speed });
    if (!this.path.length && this.seat) this.settle(this.seat, now, { x: state.x, z: state.z }, state.activity === "desk");
  }

  /** Up, and off: to a break from the desk, back to a desk from a break. */
  private setOff(now: number, view: ExtrasView, where?: "desk" | "break"): void {
    const { state } = this;
    if (state.seat && this.sat) {
      const { seat, at, from } = this.sat;
      this.onFeet = now + 1000 * onFeetIn(seat, from, (now - at) / 1000);
      this.sat.busy = now + 1000 * upIn(seat);
      Object.assign(state, { x: seat.out.x, z: seat.out.z, seat: "" });
    }
    const goal = where ?? (state.activity === "desk" ? "break" : "desk");
    this.seat = this.pick(view, goal);
    this.path = this.seat ? planWalk({ x: state.x, z: state.z }, this.seat.out, view.floor.walk) : [];
    Object.assign(state, { speed: 0, activity: goal });
    if (!this.seat) this.until = now + 5000;
  }

  private settle(seat: Seat, now: number, from: Point, desk: boolean): void {
    this.sat = { seat, at: now, from, busy: now + 1000 * seatedIn(seat, from) };
    this.until = now + between(desk ? AT_DESK : ON_BREAK, this.random);
    Object.assign(this.state, { x: seat.x, z: seat.z, facing: seat.facing, speed: 0, seat: seat.id, activity: desk ? "desk" : "break" });
  }

  /** A free seat of the kind, somewhere they can get to; not the one they are leaving. */
  private pick(view: ExtrasView, goal: "desk" | "break"): Seat | null {
    const free = view.floor.seats.filter((s) => {
      const zone = zoneAt(s.x, s.z)?.id ?? "";
      const fits = goal === "desk" ? s.kind === "desk" && DESK_ZONES.has(zone) : s.kind === "chair" && BREAK_ZONES.has(zone);
      return fits && s.id !== this.state.seat && !view.taken(s, this.state.id);
    });
    return free.length ? free[Math.floor(this.random() * free.length)] : null;
  }
}

export class Extras {
  private readonly crew: Colleague[] = [];

  constructor(private readonly states: MapSchema<ExtraState>, private readonly random: () => number = Math.random) {}

  /** They come in to work. */
  start(now: number, view: ExtrasView): void {
    const bodies = BODIES.filter((b) => b.id !== ADA_BODY.id);
    CREW.forEach((name, i) => {
      const state = new ExtraState();
      Object.assign(state, { id: `extra:${i + 1}`, name, body: bodies[(i * 3 + 1) % bodies.length].id });
      this.states.set(state.id, state);
      const one = new Colleague(state, this.random);
      this.crew.push(one);
      one.start(now, view);
    });
  }

  step(now: number, view: ExtrasView): void {
    for (const one of this.crew) one.step(now, view);
  }

  moved(now: number, view: ExtrasView): void {
    for (const one of this.crew) Object.assign(one.state, { seat: "" });
    for (const one of this.crew) one.moved(now, view);
  }

  /** Each of them: on their feet or not, and the chair they are getting onto or off. */
  where(now: number): { id: string; seated: boolean; at: Point; chair: Seat | null }[] {
    return this.crew.map((one) => ({ id: one.state.id, seated: one.state.seat !== "", at: { x: one.state.x, z: one.state.z }, chair: one.busy(now) }));
  }

  /** Is one of them in the seat (other than `id`)? */
  sitsIn(seatId: string, id: string): boolean {
    return this.crew.some((one) => one.state.id !== id && one.state.seat === seatId);
  }
}
