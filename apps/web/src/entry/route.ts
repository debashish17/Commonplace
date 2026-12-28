import { useSyncExternalStore } from 'react'

/**
 * The page's addresses: "/" says what this is, with the product's own pages beside it (entry/Site.tsx),
 * "/demo" lets a visitor try it, "/login" signs people in, and "/office" is the office; what is open
 * inside it follows, "/office/clients/<id>" and so on (app/address.ts).
 */
export const SITE_PAGES = ['/pricing', '/security', '/engineering', '/contact', '/privacy', '/terms']
/** Old addresses: Features is a part of the front page, How it works is Under the hood. */
const MOVED: Record<string, string> = { '/features': '/#features', '/how-it-works': '/engineering' }
/** M12: where Claude or ChatGPT asks to connect (auth/Consent.tsx; supabase/config.toml names it). */
export const CONSENT_PAGE = '/oauth/consent'
const PAGES = ['/', ...SITE_PAGES, '/demo', '/login', '/office', '/operator', CONSENT_PAGE]

const listeners = new Set<() => void>()
const tell = () => listeners.forEach((listener) => listener())
if (typeof window !== 'undefined') window.addEventListener('popstate', tell)

export function go(to: string, { replace = false } = {}): void {
  if (window.location.pathname === to && !window.location.href.endsWith('#')) return // a used sign-in link leaves a "#"
  window.history[replace ? 'replaceState' : 'pushState'](null, '', to)
  if (!replace) window.scrollTo(0, 0)
  tell()
  // a part of a page: there, once it is drawn
  const part = to.split('#')[1]
  if (part && !part.includes('=')) requestAnimationFrame(() => document.getElementById(part)?.scrollIntoView())
}

const listen = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export const usePath = (): string => useSyncExternalStore(listen, () => window.location.pathname)

/** For a link inside the app: `<a {...link('/demo')}>`. A new tab, or a middle click, is the browser's. */
export const link = (to: string) => ({
  href: to,
  onClick: (e: React.MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    go(to)
  },
})

/**
 * Where a page opened at this address should go instead, or null. An emailed link may land on the
 * front page, with the sign-in, or what is wrong with it, in its hash.
 */
export function detour(path: string, hash: string): string | null {
  if (MOVED[path]) return MOVED[path]
  if (inOffice(path)) return null
  // "/pricing/" is "/pricing"; an address that is no page at all shows so (App, NotFound)
  if (path.length > 1 && path.endsWith('/') && PAGES.includes(path.replace(/\/+$/, ''))) return path.replace(/\/+$/, '')
  if (path !== '/') return null
  if (hash === '#how-it-works') return '/engineering'   // it was a part of this page until 2026-12-27
  const said = new URLSearchParams(hash.replace(/^#/, ''))
  return said.has('access_token') ? '/office' : said.has('error_description') ? '/login' : null
}

/** A page of the site or the office; any other address shows that there is no such page (2026-12-28). */
export const isPage = (path: string): boolean => PAGES.includes(path) || inOffice(path)

/** "/office", or an address inside it. */
export const inOffice = (path: string): boolean => path === '/office' || path.startsWith('/office/')

const AFTER_SIGN_IN = 'commonplace.after-sign-in'
/** An address inside the office that needs signing in first: kept, and gone to once signed in. */
const KEPT = (path: string) => path.startsWith('/office/') || path === '/operator'
export const keepForSignIn = (path: string): void => { if (KEPT(path)) sessionStorage.setItem(AFTER_SIGN_IN, path) }
export function afterSignIn(): string {
  const kept = sessionStorage.getItem(AFTER_SIGN_IN)
  sessionStorage.removeItem(AFTER_SIGN_IN)
  return kept && KEPT(kept) ? kept : '/office'
}
