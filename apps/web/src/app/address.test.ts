import { describe, expect, it } from 'vitest'
import { readAddress } from './address'

describe('what an address in the office opens', () => {
  it('names a section, and a client, meeting, page or part of Admin in it', () => {
    expect(readAddress('/office')).toEqual({ section: null, id: null })
    expect(readAddress('/office/home')).toEqual({ section: 'home', id: null })
    expect(readAddress('/office/clients/c%201')).toEqual({ section: 'clients', id: 'c 1' })
    expect(readAddress('/office/meetings/m1/')).toEqual({ section: 'meetings', id: 'm1' })
    expect(readAddress('/office/admin/rooms')).toEqual({ section: 'admin', id: 'rooms' })
  })
  it('falls back to what it can for what it does not know', () => {
    expect(readAddress('/office/nowhere')).toEqual({ section: null, id: null })
    expect(readAddress('/office/admin/secrets')).toEqual({ section: 'admin', id: 'people' })
    expect(readAddress('/office/approvals/x')).toEqual({ section: 'approvals', id: null })
    expect(readAddress('/pricing')).toBeNull()
  })
})
