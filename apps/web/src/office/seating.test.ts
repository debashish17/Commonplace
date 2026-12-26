import { afterEach, describe, expect, it } from 'vitest'
import { CHAIRS, outOfSeat, seatedIn, seats, setOfficeLayout, stepBack, upIn, type Seat } from '@office/shared'
import { chairOut, tidyChairs } from './chairs'
import { Sitter } from './seating'
import { doing } from './state'

const FRAME = 1 / 60
const desk = seats().find((s) => s.part === 'seating.task-chair-black' && s.kind === 'desk')!
const sofa = seats().find((s) => s.part === 'lounge.sofa-2-seater')!
const stool = seats().find((s) => s.part === 'seating.bar-stool-with-back')!
const beside = (seat: Seat) => ({ ...seat.out, facing: seat.facing + 2, speed: 0 })
const away = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z)

/** Somebody who has been standing beside a seat. */
function standing(seat: Seat): Sitter {
  const s = new Sitter()
  s.update(FRAME, '', beside(seat))
  return s
}
/** Frame by frame until it is so, or 10 seconds have gone by; how long it took, and the largest step from one frame to the next. */
function until(s: Sitter, seatId: string, seat: Seat, there: () => boolean): { seconds: number; most: number } {
  let seconds = 0, most = 0
  while (!there() && seconds < 10) {
    const was = { x: s.x, z: s.z }
    s.update(FRAME, seatId, beside(seat))
    most = Math.max(most, away(s, was))
    seconds += FRAME
  }
  return { seconds, most }
}

afterEach(() => { for (let i = 0; i < 60; i += 1) tidyChairs(0.1) })

describe('getting onto a seat', () => {
  it('walks round, sits down and moves up to the table, without a jump, in the time the server reckons with', () => {
    for (const seat of [desk, sofa, stool]) {
      const s = standing(seat)
      expect(s.free).toBe(true)
      const { seconds, most } = until(s, seat.id, seat, () => s.at === 3)
      expect(Math.abs(seconds - seatedIn(seat, seat.out)), seat.part).toBeLessThan(0.1)
      expect(most, seat.part).toBeLessThan(0.07)   // 4 m/s
      const way = seat.way, chair = CHAIRS[seat.part]
      expect(away(s, outOfSeat(seat, { x: 0, z: chair.hips - way.work }))).toBeLessThan(1e-6)
      expect(Math.cos(s.facing - seat.facing)).toBeGreaterThan(0.999)
      expect(s).toMatchObject({ free: false, busy: false, speed: 0 })
      s.leave()
    }
  })

  it('has the chair out while they get on it, and nobody else walks through it then', () => {
    const s = standing(desk)
    until(s, desk.id, desk, () => s.at >= 1)
    expect(s.busy).toBe(true)
    expect(chairOut(desk.id)!.z).toBeCloseTo(-desk.way.sit, 6)
    // square in front of the chair, a step off it, before they sit down
    const c = chairOut(desk.id)!, front = CHAIRS[desk.part].hips + stepBack()
    expect(away(s, outOfSeat(desk, { x: Math.sin(c.turn) * front, z: c.z + Math.cos(c.turn) * front }))).toBeLessThan(0.05)
    s.leave()
  })

  it('has somebody who is first seen sitting settled at the table', () => {
    const s = new Sitter()
    s.update(FRAME, desk.id, { x: desk.x, z: desk.z, facing: desk.facing, speed: 0 })
    expect(s.at).toBe(3)
    s.leave()
  })

  it('gets up again, puts the chair back and is free to go beside it', () => {
    for (const seat of [desk, sofa]) {
      const s = standing(seat)
      until(s, seat.id, seat, () => s.at === 3)
      const { seconds, most } = until(s, '', seat, () => s.seat === null)
      expect(Math.abs(seconds - upIn(seat)), seat.part).toBeLessThan(0.1)
      expect(most, seat.part).toBeLessThan(0.07)
      expect(away(s, seat.out)).toBeLessThan(0.02)
      tidyChairs(3)
      expect(chairOut(seat.id)).toBeUndefined()
    }
  })

  it('turns back when they think better of it on the way', () => {
    const s = standing(desk)
    until(s, desk.id, desk, () => s.at > 0.5)
    const { seconds, most } = until(s, '', desk, () => s.seat === null)
    expect(seconds).toBeLessThan(upIn(desk))
    expect(most).toBeLessThan(0.07)
    expect(away(s, desk.out)).toBeLessThan(0.02)
  })

  it('stands up when the office gets other furniture', () => {
    const s = standing(desk)
    until(s, desk.id, desk, () => s.at === 3)
    setOfficeLayout('focus')
    try {
      s.update(FRAME, '', { x: 20, z: 20, facing: 0, speed: 0 })
      expect(s).toMatchObject({ seat: null, x: 20, z: 20 })
    } finally {
      setOfficeLayout('clusters')
    }
  })
})

describe('what somebody is drawn doing', () => {
  it('is typing at a desk, but listening in a call', () => {
    expect(doing({ action: 'type', callId: '' })).toBe('type')
    expect(doing({ action: 'type', callId: 'call-1' })).toBe('sit')
    expect(doing({ action: 'sit', callId: 'call-1' })).toBe('sit')
    expect(doing({ action: '', callId: 'call-1' })).toBe('')
    expect(doing(undefined)).toBe('')
  })
})
