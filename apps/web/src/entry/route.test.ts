import { describe, expect, it } from 'vitest'
import { detour, inOffice } from './route'

describe('the page’s addresses', () => {
  it('stay where they are', () => {
    for (const path of ['/', '/pricing', '/security', '/engineering', '/demo', '/login', '/office']) expect(detour(path, '')).toBeNull()
    expect(detour('/demo', '#with=abcdefgh23456789')).toBeNull()
    expect(detour('/', '#measured')).toBeNull()
  })
  it('take an emailed link in, wherever the mail service sent it', () => {
    expect(detour('/', '#access_token=a.b.c&refresh_token=d&type=magiclink')).toBe('/office')
    expect(detour('/', '#error=access_denied&error_description=Email+link+is+invalid')).toBe('/login')
  })
  it('that moved go where they are now', () => {
    expect(detour('/features', '')).toBe('/#features')
    expect(detour('/how-it-works', '')).toBe('/engineering')
    expect(detour('/', '#how-it-works')).toBe('/engineering')
  })
  it('that nobody knows stay, to say there is no such page', () => {
    expect(detour('/old/page', '')).toBeNull() // shows "no such page" (2026-12-28), it used to go home
    expect(detour('/pricing/', '')).toBe('/pricing')
  })
})

describe('addresses inside the office', () => {
  it('are the office’s, and stay where they are', () => {
    for (const path of ['/office', '/office/clients/abc', '/office/admin/people']) {
      expect(inOffice(path)).toBe(true)
      expect(detour(path, '')).toBeNull()
    }
    expect(inOffice('/officers')).toBe(false)
    expect(detour('/contact', '')).toBeNull()
  })
})
