import type { SiteEvent } from '@office/shared'
import { serverUrl } from '../net/server'
import { inOffice, isPage } from './route'

/**
 * How the site is used, for the operator's page (2026-12-28): a page visited, a button clicked, a
 * sign-in. Counted on the server by day, page and label; nothing about who, no cookie, no id.
 */
export function count(event: SiteEvent): void {
  if (import.meta.env.MODE === 'test') return
  void fetch(`${serverUrl()}/events`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(event), keepalive: true }).catch(() => undefined)
}

/** The page's own part of its address: "/office/clients/<id>" counts as "/office". */
// any address that is no page counts as one: made-up addresses do not each become a row
export const pageOf = (path: string): string => {
  const page = path.replace(/\/+$/, '') || '/'
  return inOffice(page) ? '/office' : isPage(page) ? page : '/not-found'
}

let last = ''
/** One visit for each page come to (not for every render of it). */
export function countVisit(path: string): void {
  const page = pageOf(path)
  if (page === last || page === '/operator') return
  last = page
  count({ kind: 'visit', path: page, label: '' })
}

/** Clicks on the site's own buttons and links (the front pages and the doors), by what they say. */
export function countClicks(): () => void {
  const seen = (e: MouseEvent) => {
    const el = (e.target as Element | null)?.closest('a, button')
    if (!el || !el.closest('.front, .entry') || el.closest('.op, [data-no-count]')) return
    const label = (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60)
    if (label) count({ kind: 'click', path: pageOf(window.location.pathname), label })
  }
  document.addEventListener('click', seen, { capture: true })
  return () => document.removeEventListener('click', seen, { capture: true })
}

const told = new Set<string>()
/**
 * What to call a fault, with nothing in it of whoever met it: the engine's own words name only
 * code; any other message may quote a record or an address, so of those only the kind is kept,
 * and that a file did not load.
 */
export function faultLabel(fault: unknown): string {
  if (!(fault instanceof Error)) return 'Something that is no error'
  if (/^(Could not load|Failed to load) /.test(fault.message)) return `${fault.name}: could not load a file`
  const own = fault instanceof TypeError || fault instanceof ReferenceError || fault instanceof RangeError
  return (own ? `${fault.name}: ${fault.message}` : fault.name).replace(/https?:\S+/g, 'a file').replace(/\s+/g, ' ').trim().slice(0, 60)
}

/** A page that broke: each kind once, and at most five, until the page is loaded again. */
export function countFault(fault: unknown): void {
  const path = pageOf(window.location.pathname), label = faultLabel(fault), key = `${path} ${label}`
  if (told.has(key) || told.size >= 5) return
  told.add(key)
  count({ kind: 'error', path, label })
}

/** Faults nobody caught. Those of extensions and of scripts from elsewhere are not this page's. */
export function countFaults(): () => void {
  const broke = (e: ErrorEvent) => { if (e.error && e.filename.startsWith(window.location.origin)) countFault(e.error) }
  const refused = (e: PromiseRejectionEvent) => {
    if (e.reason instanceof Error && e.reason.stack?.includes(window.location.origin)) countFault(e.reason)
  }
  window.addEventListener('error', broke)
  window.addEventListener('unhandledrejection', refused)
  return () => { window.removeEventListener('error', broke); window.removeEventListener('unhandledrejection', refused) }
}

/** A sign-in, once a session, by how ("google", "email"). */
export function countSignIn(sessionId: string, how: string): void {
  const key = `commonplace.counted.${sessionId}`
  if (sessionStorage.getItem(key)) return
  sessionStorage.setItem(key, '1')
  count({ kind: 'signin', path: '/login', label: how.slice(0, 60) })
}
