import { describe, expect, it, vi } from 'vitest'

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
const { explain, ownClient, shownClients } = await import('./data')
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

describe('what the database refuses', () => {
  it('is said in plain words', () => {
    expect(explain('forbidden')).toBe("You can't make that change.")
    expect(explain('this is the last admin: make someone else an admin first')).toBe('This is the last admin: make someone else an admin first.')
    expect(explain('new row for relation "clients" violates check constraint "clients_name_check"')).toBe('That is empty, or too long to keep.')
  })
})
