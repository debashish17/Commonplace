import { CHAIRS, chairAt, intoSeat, outOfSeat, riseSeconds, seatById, sitSeconds, stepBack, walkRound, type Point, type Seat } from '@office/shared'
import { leaveChair, moveChair } from './chairs'
import { turnToward } from './turn'

/**
 * Somebody getting onto a seat, sitting on it, getting off it again. The server only says who is
 * in which seat; how they get there is worked out here, for everybody alike: round the chair as
 * it is pulled out, down onto it, up to the table with it (packages/shared, people/seating.ts).
 */
export class Sitter {
  /** The seat they are on, or on their way to or from. */
  seat: Seat | null = null
  /** How far along: 0 on their feet and free to go, 1 before the pulled-out chair, 2 in it, 3 at the table. */
  at = 0
  /** On their way off the seat. */
  rising = false
  /** Where they are, which way they look (radians about +y), and how fast they walk. */
  x = 0
  z = 0
  facing = 0
  speed = 0
  private known = false
  /** What is left of the turn they came with when they sit down: they are square in the chair soon after. */
  private askew = 0
  /** In the seat's frame: where their way in began, or where their way out ends. */
  private from: Point = { x: 0, z: 0 }
  /** Seconds for each third of `at`, and how much of the first is walking: the rest is for turning. */
  private seconds = [1, 1, 1]
  private there = 1

  /** Whether they are on their feet, so that walking is up to them again. */
  get free(): boolean {
    return this.seat === null || (this.rising && this.at < 1)
  }
  /** Whether they are pulling a chair out or pushing it in: others walk round it. */
  get busy(): boolean {
    return this.seat !== null && (this.rising || this.at < 3)
  }
  /** How far round the chair, while `at` is under 1: 1 is before they turn to sit down. */
  get round(): number {
    return Math.min(1, this.at / this.there)
  }
  /** Where, while `at` is under 1, they stop walking and turn to sit down. */
  get turns(): number {
    return this.there
  }
  /** Whether they take steps, on their way round the chair. */
  get walks(): boolean {
    return this.at < this.there && this.speed > 0.15
  }

  /**
   * `dt` seconds on. `seatId`: the seat the server has them in ("" for none). `floor`: where they
   * are when they are not on a seat. `scale`: their size against the moves' (hipsScale).
   */
  update(dt: number, seatId: string, floor: { x: number; z: number; facing: number; speed: number }, scale = 1): void {
    const wanted = (seatId && seatById(seatId)) || null
    if (this.seat && seatById(this.seat.id) !== this.seat) this.leave()   // the office has got other furniture
    if (wanted && wanted !== this.seat) {
      if (this.seat) leaveChair(this.seat)
      this.seat = wanted
      this.at = this.known ? 0 : 3   // who is first seen sitting has been there for a while
      this.setOff(this.known ? this : wanted.out, false)
    }
    if (!this.known) this.facing = floor.facing
    this.known = true
    const was = { x: this.x, z: this.z }
    const { seat } = this
    if (!seat) return this.stand(floor, dt)

    if (this.rising !== (wanted === null)) {
      this.rising = wanted === null
      this.setOff(this.at < 1 ? outOfSeat(seat, this.from) : seat.out, this.rising)
    }
    const chair = CHAIRS[seat.part], { way } = seat
    if (this.rising) this.at = Math.max(0, this.at - dt / this.seconds[Math.max(0, Math.ceil(this.at) - 1)])
    else if (this.at < 3) this.at = Math.min(3, this.at + dt / this.seconds[Math.floor(this.at)])
    const c = chairAt(way, this.at < 1 ? this.round : this.at)
    if (chair.moves) moveChair(seat, c.z, c.turn)
    if (this.at >= 1) {
      const ahead = chair.hips + stepBack(scale) * ahead01(this.at)
      Object.assign(this, outOfSeat(seat, { x: Math.sin(c.turn) * ahead, z: c.z + Math.cos(c.turn) * ahead }))
      this.askew *= Math.exp(-SQUARE * dt)
      this.facing = seat.facing + c.turn + this.askew
      this.speed = 0
      return
    }
    if (this.at === 0 && this.rising) {
      leaveChair(seat)
      this.seat = null
      this.rising = false
      return this.stand(floor, dt)
    }
    // off the front of the seat while they take steps, as far as anybody, and up against it to sit down
    const step = stepBack(scale), off = this.rising ? smooth((1 - this.at) / 0.3) : 1 - smooth((this.at - this.there) / (1 - this.there))
    const p = outOfSeat(seat, walkRound(chair, way, this.from, this.round, step, (way.aside + stepBack() - step) * off))
    if (this.rising) {
      // by the time they are round the chair they are where they have walked to
      const end = outOfSeat(seat, this.from)
      p.x += (floor.x - end.x) * (1 - this.at)
      p.z += (floor.z - end.z) * (1 - this.at)
    }
    Object.assign(this, p)
    const gone = Math.hypot(p.x - was.x, p.z - was.z)
    const heading = !this.rising && this.at >= this.there ? seat.facing + way.turn : gone > 1e-4 ? Math.atan2(p.x - was.x, p.z - was.z) : this.facing
    this.facing = turnToward(this.facing, heading, dt)
    const askew = this.facing - seat.facing - way.turn
    this.askew = Math.atan2(Math.sin(askew), Math.cos(askew))
    if (dt > 0) this.speed = Math.min(3, gone / dt)
  }

  /** Gone from the office: the chair is free. */
  leave(): void {
    if (this.seat) leaveChair(this.seat)
    this.seat = null
  }

  private setOff(from: Point, rising: boolean): void {
    const seat = this.seat!, chair = CHAIRS[seat.part]
    this.from = intoSeat(seat, from)
    const { walk, turn = 0, down, roll }: ReturnType<typeof riseSeconds> & { turn?: number } = (rising ? riseSeconds : sitSeconds)(chair, seat.way, this.from)
    this.at *= this.at < 1 ? walk / (walk + turn) / this.there : 1   // as far round as they were
    this.there = walk / (walk + turn)
    this.seconds = [walk + turn, down, roll]
  }

  private stand(floor: { x: number; z: number; facing: number; speed: number }, dt: number): void {
    this.x = floor.x
    this.z = floor.z
    this.facing = turnToward(this.facing, floor.facing, dt)
    this.speed = floor.speed
    this.at = 0
  }
}

/** The others in the office by session id, and Ada ("ada"). */
export const sitters = new Map<string, Sitter>()

const SQUARE = 9   // 1/s
const smooth = (t: number): number => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c) }

/** How far in front of the seat somebody is while they sit down on it, as a share of the step back onto it. */
export const ahead01 = (at: number): number => 1 - smooth(at - 1)
