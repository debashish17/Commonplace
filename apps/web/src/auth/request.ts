import { MyRequest } from '@office/shared'
import { serverUrl } from '../net/server'
import { supabase } from './store'

/**
 * Somebody signed in with no office yet asks the developer for one (2026-12-28). The server takes
 * their address from the sign-in, so it is the one an office is made for.
 */
const token = async () => (await supabase?.auth.getSession())?.data.session?.access_token ?? null

export async function myRequest(): Promise<MyRequest> {
  const t = await token()
  if (!t) return null
  const res = await fetch(`${serverUrl()}/notes/mine`, { headers: { Authorization: `Bearer ${t}` } })
  if (!res.ok) throw new Error('could not look')
  return MyRequest.parse(await res.json())
}

export async function requestOffice(team: string, message: string, email: string): Promise<string | null> {
  const t = await token()
  if (!t) return 'Sign in again first.'
  const res = await fetch(`${serverUrl()}/notes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
    body: JSON.stringify({ kind: 'access', email, team, message, page: '/login' }),
  }).catch(() => null)
  if (!res) return 'The server could not be reached. Try again in a moment.'
  if (res.ok) return null
  return ((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'That did not go through. Try again.'
}
