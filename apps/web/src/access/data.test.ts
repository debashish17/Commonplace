import { describe, expect, it, vi } from 'vitest'

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
const { explain, meetingTitle, ownClient, shownClients } = await import('./data')
const { useNet } = await import('../net/state')
type Row = Parameters<typeof shownClients>[0][number]

const client = (name: string, more: Partial<Row> = {}): Row => ({
  id: name, name, status: 'active', isPrivate: false, contact: { name: null, role: null, email: null }, team: [], projects: [], ...more,
})
const clients = [
  client('Zenith', { status: 'closed' }),
  client('Acme Co', { team: [{ personId: 'theo', isLead: true }], projects: [{ id: 'p', name: 'Website relaunch' }], contact: { name: 'Alex Morgan', role: null, email: null } }),
  client('Initech', { status: 'at_risk', team: [{ personId: 'theo', isLead: false }] }),
  client('Beta', { projects: [{ id: 'q', name: 'Audit' }] }),
]
const names = (rows: Row[]) => rows.map((c) => c.name)

describe('the client list', () => {
  it('shows all, yours or those at risk, with closed ones last', () => {
    expect(names(shownClients(clients, 'all', '', 'theo'))).toEqual(['Acme Co', 'Beta', 'Initech', 'Zenith'])
    expect(names(shownClients(clients, 'mine', '', 'theo'))).toEqual(['Acme Co', 'Initech'])
    expect(names(shownClients(clients, 'at_risk', '', 'theo'))).toEqual(['Initech'])
  })
  it('finds a client by its name, its contact or a project', () => {
    for (const q of ['acme', 'morgan', 'RELAUNCH']) expect(names(shownClients(clients, 'all', q, 'theo'))).toEqual(['Acme Co'])
    expect(shownClients(clients, 'all', 'nobody', 'theo')).toEqual([])
  })
  it('suggests asking about a client you lead, then one you work on, then any open one', () => {
    expect(ownClient(clients, 'theo')?.name).toBe('Acme Co')
    expect(ownClient(clients.slice(2), 'theo')?.name).toBe('Initech')
    expect(ownClient(clients.slice(2), 'maya')?.name).toBe('Beta')
    expect(ownClient([clients[0]], 'maya')).toBeUndefined()
  })
})

describe("a past meeting's title", () => {
  const nameOf = (id: string) => ({ maya: 'Maya Patel', theo: 'Theo Grant' })[id] ?? 'Someone'
  const meeting = { zoneId: 'acme_room', startedAt: '2026-12-10T10:00:00+00:00', attendees: ['maya', 'theo', 'gone'] }
  const given = (since: string) => [{ zoneId: 'acme_room', clientId: 'globex', projectId: null, since }]
  it('is its room, called after the client only if the room was the client’s by then', () => {
    useNet.setState({ pass: { role: 'member', guestRooms: [], closedRooms: [], roomNames: { acme_room: 'Globex room' } } })
    expect(meetingTitle(meeting, given('2026-12-01T09:00:00+00:00'), nameOf)).toBe('Globex room')
    expect(meetingTitle(meeting, given('2026-12-20T09:00:00+00:00'), nameOf)).toBe('Client room')
    useNet.setState({ pass: null })
    expect(meetingTitle(meeting, [], nameOf)).toBe('Client room')
  })
  it('is who was there, for a call outside the rooms', () => {
    expect(meetingTitle({ ...meeting, zoneId: null }, [], nameOf)).toBe('Call: Maya Patel, Theo Grant')
    expect(meetingTitle({ ...meeting, zoneId: null, attendees: [] }, [], nameOf)).toBe('Call')
  })
})

describe('what the database refuses', () => {
  it('is said in plain words', () => {
    expect(explain('forbidden')).toBe("You can't make that change.")
    expect(explain('this is the last admin: make someone else an admin first')).toBe('This is the last admin: make someone else an admin first.')
    expect(explain('new row for relation "clients" violates check constraint "clients_name_check"')).toBe('That is empty, or too long to keep.')
  })
})
