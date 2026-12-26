import type { Seat } from '@office/shared'

/**
 * Chairs that are not in their place: pulled out, turned to somebody sitting down, rolled up to
 * the table with them. Whoever is on a chair moves it (seating.ts) and Furniture draws it there;
 * one that is left out of its place, because its sitter has gone home, goes back by itself.
 */
type Moved = { part: string; z: number; turn: number; held: boolean }

const moved = new Map<string, Moved>()
/** Counts the changes to the chairs of each part, so that only those are drawn again. */
const changes = new Map<string, number>()
const HOME = 3   // 1/s: how quickly a chair nobody holds goes back
const THERE = 0.002

const changed = (part: string) => changes.set(part, chairChanges(part) + 1)
export const chairChanges = (part: string): number => changes.get(part) ?? 0

/** The chair of a seat stands `z` metres ahead of its place (behind it when negative), turned by `turn` to its sitter's left. */
export function moveChair(seat: Seat, z: number, turn: number): void {
  const m = moved.get(seat.id)
  if (m) {
    m.held = true
    if (m.z === z && m.turn === turn) return
    m.z = z
    m.turn = turn
  } else {
    if (z === 0 && turn === 0) return
    moved.set(seat.id, { part: seat.part, z, turn, held: true })
  }
  changed(seat.part)
}

/** Nobody is on this seat any more. */
export function leaveChair(seat: Seat): void {
  const m = moved.get(seat.id)
  if (m) m.held = false
}

/** Where a chair is, by its seat's id; undefined for one in its place. */
export const chairOut = (id: string): Readonly<{ z: number; turn: number }> | undefined => moved.get(id)

/** `dt` seconds on: chairs that nobody holds go back to their place. */
export function tidyChairs(dt: number): void {
  const k = 1 - Math.exp(-HOME * dt)
  for (const [id, m] of moved) {
    if (m.held) continue
    m.z -= m.z * k
    m.turn -= m.turn * k
    if (Math.abs(m.z) < THERE && Math.abs(m.turn) < THERE) moved.delete(id)
    changed(m.part)
  }
}
