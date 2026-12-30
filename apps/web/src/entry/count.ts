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

/** A sign-in, once a session, by how ("google", "email"). */
export function countSignIn(sessionId: string, how: string): void {
  const key = `commonplace.counted.${sessionId}`
  if (sessionStorage.getItem(key)) return
  sessionStorage.setItem(key, '1')
  count({ kind: 'signin', path: '/login', label: how.slice(0, 60) })
}
