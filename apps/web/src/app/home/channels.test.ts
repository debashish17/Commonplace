import { describe, expect, it } from 'vitest'
import type { Person } from '../../net/room'
import { dmEntries, openTo } from './channels'

const here = (userId: string, name: string): Person => ({ id: `s-${userId}`, userId, name, status: 'available', role: 'member', callId: '' })
const team = [{ id: 'maya', name: 'Maya' }, { id: 'theo', name: 'Theo' }, { id: 'priya', name: 'Priya' }]

describe('who to write to', () => {
  it('lists whoever is here first, then the team that is away, each once', () => {
    const list = dmEntries({ me: 'maya', guest: false, here: [here('theo', 'Theo')], team, known: [] })
    expect(list.map((e) => [e.name, e.here])).toEqual([['Theo', true], ['Priya', false]])
    expect(list[1].channel).toBe('dm:maya|priya')
  })

  it('shows a guest only the people here and those they already write with', () => {
    const list = dmEntries({ me: 'sam', guest: true, here: [here('theo', 'Theo')], team, known: ['dm:priya|sam'] })
    expect(list.map((e) => e.name)).toEqual(['Theo', 'Priya'])
  })
})

describe('the channel to show', () => {
  const guest = { role: 'guest' as const, guestRooms: ['acme_room'], closedRooms: [] }
  it('is the one asked for when it is open to you', () => {
    expect(openTo('office', { role: 'member', guestRooms: [], closedRooms: [] }, 'maya')).toBe('office')
    expect(openTo('office', null, 'maya')).toBe('office')
  })
  it('is their own room for a guest, and nothing for one without a room', () => {
    expect(openTo('office', guest, 'sam')).toBe('room:acme_room')
    expect(openTo('dm:maya|sam', guest, 'sam')).toBe('dm:maya|sam')
    expect(openTo('office', { ...guest, guestRooms: [] }, 'sam')).toBeNull()
  })
})
