import { useClientPick } from '../access/data'
import { useAdminPage, type AdminPage } from '../access/AdminSection'
import { useMeetingPick } from '../access/MeetingsSection'
import { useBrainPick } from '../brain/BrainSection'
import { useAuth } from '../auth/store'
import { go } from '../entry/route'
import { openSection } from './sections'
import { useApp, type Section } from './store'

/*
 * What is open inside the office, in the address (product review, 2026-12-28): "/office" is the 3D
 * view, "/office/clients/<id>" a client, "/office/meetings/<id>" a meeting, "/office/brain/<id>" a
 * page, "/office/admin/<page>" a part of Admin. Back, Forward and a reload follow it, and a link to
 * one can be sent to a colleague.
 */

const SECTIONS: readonly Section[] = ['home', 'clients', 'meetings', 'approvals', 'myday', 'brain', 'admin']
const ADMIN_PAGES: readonly AdminPage[] = ['people', 'clients', 'records', 'rooms', 'office', 'ai']

/** The address of what is open now. */
export function addressNow(): string {
  const { mode } = useApp.getState()
  if (mode === 'office') return '/office'
  // a section this person may not open shows Home, and says so
  const section = openSection(useApp.getState().section, useAuth.getState().me?.role)
  const one = (id: string | null) => (id ? `/${encodeURIComponent(id)}` : '')
  if (section === 'clients') return `/office/clients${one(useClientPick.getState().id)}`
  if (section === 'meetings') return `/office/meetings${one(useMeetingPick.getState().id)}`
  if (section === 'brain') return `/office/brain${one(useBrainPick.getState().id)}`
  if (section === 'admin') return `/office/admin/${useAdminPage.getState().page}`
  return `/office/${section}`
}

/** What an address opens: `null` for one that is not the office's. */
export function readAddress(path: string): { section: Section | null; id: string | null } | null {
  const parts = path.replace(/\/+$/, '').split('/').slice(1)
  if (parts[0] !== 'office') return null
  if (parts.length === 1) return { section: null, id: null }
  const section = SECTIONS.find((s) => s === parts[1])
  if (!section) return { section: null, id: null }
  const id = parts[2] ? decodeURIComponent(parts[2]) : null
  if (section === 'admin') return { section, id: ADMIN_PAGES.find((p) => p === id) ?? 'people' }
  return { section, id: section === 'clients' || section === 'meetings' || section === 'brain' ? id : null }
}

/** Opens what an address names. */
export function openAddress(path: string): void {
  const read = readAddress(path)
  if (!read) return
  if (!read.section) { useApp.getState().setMode('office'); return }
  if (read.section === 'clients' && read.id) useClientPick.getState().pick(read.id)
  if (read.section === 'meetings' && read.id) useMeetingPick.getState().pick(read.id)
  if (read.section === 'brain') useBrainPick.getState().pick(read.id)
  if (read.section === 'admin' && read.id) useAdminPage.getState().open(read.id as AdminPage)
  useApp.getState().setSection(read.section)
}

/**
 * Keeps the address and what is open in step, while you are in the office: opens what the address
 * names, writes each change into the history, and follows Back and Forward.
 */
export function followAddress(): () => void {
  let reading = false
  const read = (path: string) => { reading = true; try { openAddress(path) } finally { reading = false } }
  read(window.location.pathname)
  const write = () => {
    if (reading) return
    const now = addressNow()
    if (now !== window.location.pathname) go(now)
  }
  const back = () => read(window.location.pathname)
  window.addEventListener('popstate', back)
  const stop = [useApp, useClientPick, useMeetingPick, useBrainPick, useAdminPage].map((store) => (store as { subscribe: (f: () => void) => () => void }).subscribe(write))
  return () => { window.removeEventListener('popstate', back); stop.forEach((s) => s()) }
}
