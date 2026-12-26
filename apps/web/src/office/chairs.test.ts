import { describe, expect, it } from 'vitest'
import { seats } from '@office/shared'
import { chairChanges, chairOut, leaveChair, moveChair, tidyChairs } from './chairs'

const [one, other] = seats().filter((s) => s.part === 'seating.task-chair-black')

describe('chairs out of their place', () => {
  it('stand where whoever is on them has them, and only they are drawn again', () => {
    const before = chairChanges(one.part)
    moveChair(one, -0.3, 1)
    expect(chairOut(one.id)).toMatchObject({ z: -0.3, turn: 1 })
    expect(chairOut(other.id)).toBeUndefined()
    expect(chairChanges(one.part)).toBe(before + 1)
    moveChair(one, -0.3, 1)   // held still
    expect(chairChanges(one.part)).toBe(before + 1)
    expect(chairChanges('seating.visitor-chair')).toBe(0)
  })

  it('stay there while they are held, and go back to their place once they are left', () => {
    tidyChairs(5)
    expect(chairOut(one.id)).toMatchObject({ z: -0.3, turn: 1 })
    leaveChair(one)
    tidyChairs(0.1)
    expect(chairOut(one.id)!.z).toBeGreaterThan(-0.3)
    for (let i = 0; i < 40; i += 1) tidyChairs(0.1)
    expect(chairOut(one.id)).toBeUndefined()
    const after = chairChanges(one.part)
    tidyChairs(0.1)
    expect(chairChanges(one.part)).toBe(after)
  })
})
