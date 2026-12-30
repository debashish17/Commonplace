import { Analytics, type BeforeSendEvent } from '@vercel/analytics/react'
import { OVERVIEW, TRIAL } from '../view'
import { pageOf } from './count'
import { usePath } from './route'

/**
 * What Vercel may be told of an address: the page's name. Which client or meeting is open, and what
 * stands behind "?" or "#" (sign-in links, consent requests, demo invitations), stays here.
 */
export function onlyPage(event: BeforeSendEvent): BeforeSendEvent | null {
  const url = new URL(event.url)
  const page = pageOf(url.pathname)
  return page === '/operator' ? null : { ...event, url: url.origin + page }
}

/** Visits in Vercel Web Analytics (2026-12-30): the published site only, one for each page come to. */
export default function SiteAnalytics() {
  const page = pageOf(usePath())
  if (!import.meta.env.PROD || OVERVIEW || TRIAL) return null
  // naming the route turns off its own watching of the address, which would count every record opened
  const shown = page === '/operator' ? null : page
  return <Analytics mode="production" route={shown} path={shown} beforeSend={onlyPage} />
}
