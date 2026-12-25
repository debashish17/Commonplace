import { describe, expect, it } from 'vitest'
import { BODIES } from '@office/shared'
import { lookOf } from './look'

describe('lookOf', () => {
  it('gives somebody who has not chosen a look the same one on every visit', () => {
    const visits = ['s1', 's2', 'a9Xk', 'q0'].map((id) => lookOf({ id, userId: 'user-theo', look: '' }).body)
    expect(new Set(visits).size).toBe(1)
  })

  it('differs between people, by who they are', () => {
    const bodies = new Set(Array.from({ length: 40 }, (_, i) => lookOf({ id: 's', userId: `user-${i}`, look: '' }).body))
    expect(bodies.size).toBeGreaterThan(3)
  })

  it('keeps the look somebody chose', () => {
    const chosen = { body: BODIES[2].id, top: '#224466', bottom: null, shoes: null, hair: null, accessory: 'glasses' as const }
    expect(lookOf({ id: 's1', userId: 'user-theo', look: JSON.stringify(chosen) })).toEqual(chosen)
  })
})
