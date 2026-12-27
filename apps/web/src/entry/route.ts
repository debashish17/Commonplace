import { useSyncExternalStore } from 'react'

/**
 * The page's addresses: "/" says what this is, with the product's own pages beside it (entry/Site.tsx),
 * "/demo" lets a visitor try it, "/login" signs people in, and "/office" is the office. What is open
 * inside the office is not in the address.
 */
export const SITE_PAGES = ['/pricing', '/security', '/engineering']
/** Old addresses: Features is a part of the front page, How it works is Under the hood. */
const MOVED: Record<string, string> = { '/features': '/#features', '/how-it-works': '/engineering' }
/** M12: where Claude or ChatGPT asks to connect (auth/Consent.tsx; supabase/config.toml names it). */
export const CONSENT_PAGE = '/oauth/consent'
const PAGES = ['/', ...SITE_PAGES, '/demo', '/login', '/office', CONSENT_PAGE]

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
  if (!PAGES.includes(path)) return '/'
  if (path !== '/') return null
  if (hash === '#how-it-works') return '/engineering'   // it was a part of this page until 2026-12-27
  const said = new URLSearchParams(hash.replace(/^#/, ''))
  return said.has('access_token') ? '/office' : said.has('error_description') ? '/login' : null
}
