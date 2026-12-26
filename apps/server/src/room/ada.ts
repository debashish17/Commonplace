import { ADA_DESK, TICK_DT, adaGoal, adaRoom, nearestWalkable, onFeetIn, planWalk, seatedIn, stepAda, upIn, zoneAt, type Floor, type Point, type Seat } from "@office/shared";
import type { AdaState } from "./schema.js";

/** What Ada needs to know of the office to move about in it. */
export type AdaView = {
  floor: Floor;
  calls: readonly { privacy: string; place: string }[];
  /** Whom she walks round. */
  others: readonly Point[];
  taken: (seat: Seat) => boolean;
  /** How many people in a room have no chair. */
  standing: (zoneId: string) => number;
};

/**
 * Where Ada is (M8). She sits at her desk by the reception, walks to the room of a business
 * meeting and takes a chair at its table, and goes back after. In a full room hers is the chair
 * that somebody else gets: then she stands.
 */
export class AdaMoves {
  /** "desk", or the room she is wanted in; "" makes her plan again. */
  private goal = "";
  private seat: Seat | null = null;
  private path: Point[] = [];
  private held: number | undefined;
  private gaveUpChair = false;
  private sat: { seat: Seat; at: number; from: Point; busy: number } | null = null;
  private onFeet = 0;

  constructor(private readonly ada: AdaState) {}

  /** She is at work when the office opens. */
  start(floor: Floor): void {
    const seat = this.deskSeat(floor);
    this.goal = "desk";
    this.seat = seat;
    if (seat) this.settle(seat, 0, seat.out);
    else Object.assign(this.ada, nearestWalkable(ADA_DESK.x, ADA_DESK.z, floor.walk));
  }

  /** The furniture moved: everybody stood up. */
  moved(floor: Floor): void {
    const { ada } = this;
    Object.assign(ada, floor.walk.nearestWalkable({ x: ada.x, z: ada.z }, 3) ?? floor.spawn, { seat: "", speed: 0 });
    this.goal = "";
    this.sat = null;
    this.onFeet = 0;
  }

  /** The chair she is getting onto or off, while others walk round it. */
  busy(now: number): Seat | null {
    return this.sat && now < this.sat.busy ? this.sat.seat : null;
  }

  step(now: number, view: AdaView): void {
    const { ada } = this, { floor } = view;
    const zoneId = adaRoom(view.calls)?.id ?? null;
    if ((zoneId ?? "desk") !== this.goal) {
      this.goal = zoneId ?? "desk";
      this.gaveUpChair = false;
      this.setOff(now, view, zoneId);
    } else if (ada.seat && zoneId && view.standing(zoneId) > this.chairs(zoneId, view).length) {
      this.gaveUpChair = true;   // somebody is left without a chair
      this.setOff(now, view, zoneId);
    }
    if (now < this.onFeet || ada.seat) return;
    if (this.path.length) {
      if (this.seat && view.taken(this.seat)) this.setOff(now, view, zoneId);   // somebody was quicker
      const next = stepAda({ x: ada.x, z: ada.z, facing: ada.facing, speed: ada.speed, path: this.path, held: this.held }, TICK_DT, floor.walk, view.others);
      this.path = next.path;
      this.held = next.held;
      Object.assign(ada, { x: next.x, z: next.z, facing: next.facing, speed: next.speed });
      if (this.path.length) return;
      if (this.seat) return this.settle(this.seat, now, { x: ada.x, z: ada.z }, zoneId);
    }
    if (ada.activity !== "walking") return;
    const middle = zoneId ? tableIn(floor, zoneId) : null;
    if (middle) ada.facing = Math.atan2(middle.x - ada.x, middle.z - ada.z);
    this.arrived(zoneId);
  }

  private setOff(now: number, view: AdaView, zoneId: string | null): void {
    const { ada } = this, { floor } = view;
    if (ada.seat && this.sat) {
      const { seat, at, from } = this.sat;
      this.onFeet = now + 1000 * onFeetIn(seat, from, (now - at) / 1000);
      this.sat.busy = now + 1000 * upIn(seat);
      Object.assign(ada, { x: seat.out.x, z: seat.out.z, seat: "" });
    }
    const desk = zoneId ? null : this.deskSeat(floor);
    this.seat = zoneId ? this.chair(zoneId, view) : desk && !view.taken(desk) ? desk : null;
    const to = this.seat?.out ?? adaGoal(view.calls, floor.walk, floor.seats).point;
    this.path = planWalk({ x: ada.x, z: ada.z }, to, floor.walk);
    Object.assign(ada, { speed: 0, zoneId: "", activity: "walking" });
  }

  private settle(seat: Seat, now: number, from: Point, zoneId: string | null = null): void {
    this.sat = { seat, at: now, from, busy: now + 1000 * seatedIn(seat, from) };
    Object.assign(this.ada, { x: seat.x, z: seat.z, facing: seat.facing, speed: 0, seat: seat.id });
    this.arrived(zoneId);
  }

  private arrived(zoneId: string | null): void {
    Object.assign(this.ada, { speed: 0, zoneId: zoneId ?? "", activity: zoneId ? "meeting" : "desk" });
  }

  private deskSeat(floor: Floor): Seat | null {
    return floor.seats.find((s) => s.part === "seating.executive-chair" && Math.hypot(s.x - ADA_DESK.x, s.z - ADA_DESK.z) < 3) ?? null;
  }

  /** Free chairs at the table people meet at in a room. */
  private chairs(zoneId: string, view: AdaView): Seat[] {
    return tableSeats(view.floor, zoneId).filter((s) => !view.taken(s) && s.id !== this.ada.seat);
  }

  /** The one she takes: with the others, but not right beside one of them if she can help it; and enough left for everybody. */
  private chair(zoneId: string, view: AdaView): Seat | null {
    const free = this.chairs(zoneId, view);
    if (this.gaveUpChair || free.length <= view.standing(zoneId)) return null;
    const away = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
    const people = tableSeats(view.floor, zoneId).filter((s) => view.taken(s));
    const cost = (s: Seat) => people.reduce((sum, p) => sum + away(p, s), 0) + (people.some((p) => away(p, s) < 0.85) ? 0.5 : 0);
    return free.reduce<Seat | null>((best, s) => (best && cost(best) <= cost(s) ? best : s), null);
  }
}

/** The chairs round a room's tables; desks are not for meetings. */
const tableSeats = (floor: Floor, zoneId: string): Seat[] =>
  floor.seats.filter((s) => s.table && !s.table.part.startsWith("workstation.") && zoneAt(s.x, s.z)?.id === zoneId);

/** The middle of the table in a room: that of the chairs round it. */
function tableIn(floor: Floor, zoneId: string): Point | null {
  const seats = tableSeats(floor, zoneId);
  if (!seats.length) return null;
  return { x: seats.reduce((sum, s) => sum + s.x, 0) / seats.length, z: seats.reduce((sum, s) => sum + s.z, 0) / seats.length };
}
