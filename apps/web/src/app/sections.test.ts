import { describe, expect, it } from 'vitest'
import { openSection, sectionsFor } from './sections'

describe('the rail', () => {
  it('shows a guest Home only, the team its records, and Admin to admins', () => {
    expect(sectionsFor('guest').flat()).toEqual(['home'])
    expect(sectionsFor('member').flat()).toEqual(['home', 'clients', 'meetings', 'approvals', 'myday', 'brain'])
    expect(sectionsFor('admin').flat()).toEqual([...sectionsFor('member').flat(), 'admin'])
    expect(sectionsFor(undefined)).toEqual(sectionsFor('admin')) // development without sign-in
  })

  it('opens Home when a section is not yours, also when your role changes while you are in it', () => {
    expect(openSection('admin', 'admin')).toBe('admin')
    expect(openSection('admin', 'member')).toBe('home')
    expect(openSection('brain', 'guest')).toBe('home')
  })
})
