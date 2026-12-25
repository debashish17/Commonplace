import { describe, expect, it } from 'vitest'
import { seeded } from './random'

describe('seeded', () => {
  it('gives exactly the numbers of the plain formula, which every painted floor and street comes from', () => {
    for (const start of [1, 7, 41, 2147483646]) {
      let seed = start
      const plain = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
      const rand = seeded(start)
      for (let i = 0; i < 100_000; i++) if (rand() !== plain()) throw new Error(`differs from seed ${start} at ${i}`)
    }
  })

  it('stays above 0 and below 1', () => {
    const rand = seeded(3)
    const all = Array.from({ length: 10_000 }, rand)
    expect(Math.min(...all)).toBeGreaterThan(0)
    expect(Math.max(...all)).toBeLessThan(1)
  })
})
