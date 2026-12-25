import { DemoEntry, DemoFriends, inDemoCopy, type DemoKey } from '@office/shared'
import { leaveFirst, supabase, useAuth } from '../auth/store'
import { sentence, serverUrl } from '../net/server'

/**
 * A visitor's way into the demo: a copy of the demo office of their own, another seat in it, and
 * a friend's link. The server answers with an account made for that copy; the page signs in with
 * it. Used on the front pages, so it brings nothing of the office with it.
 */
export type Went = { ok: true } | { ok: false; error: string }

/** You are in a visitor's copy, and not in an office of your own. */
export const useInCopy = (): boolean => useAuth((s) => inDemoCopy(s.me?.email))

const TRY_AGAIN = 'That did not work right now. Try again.'
type Schema<T> = { safeParse(v: unknown): { success: true; data: T } | { success: false } }

/** Ask the demo's side of the server, as whoever is signed in. */
export async function askDemo<T>(path: string, schema: Schema<T>, body?: unknown): Promise<T> {
  const token = (await supabase?.auth.getSession())?.data.session?.access_token
  const res = await fetch(`${serverUrl()}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => null)
  if (!res) throw new Error('The office does not answer. Try again in a moment.')
  const out = (await res.json().catch(() => ({}))) as { error?: string }
  if (!res.ok) throw new Error(out.error ? sentence(out.error) : TRY_AGAIN)
  const parsed = schema.safeParse(out)
  if (!parsed.success) throw new Error(TRY_AGAIN)
  return parsed.data
}

/** Sign in with the account the server gave, once it has given one: until then you stay who you are. */
async function enter(entry: Promise<DemoEntry>): Promise<Went> {
  try {
    const account = await entry
    await leaveFirst()
    const { error } = await supabase!.auth.signInWithPassword(account)
    return error ? { ok: false, error: 'The demo sign-in did not work. Try again in a moment.' } : { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : TRY_AGAIN }
  }
}

export const startDemo = (): Promise<Went> => enter(askDemo('/demo', DemoEntry, {}))
export const joinFriend = (code: string, person: DemoKey): Promise<Went> => enter(askDemo('/demo/join', DemoEntry, { code, person }))
export const sitAs = (person: DemoKey): Promise<Went> => enter(askDemo('/demo/as', DemoEntry, { person }))
export const loadFriends = (code: string): Promise<DemoFriends> => askDemo('/demo/friends', DemoFriends, { code })

export const friendLink = (code: string): string => `${window.location.origin}/demo#with=${code}`
export const codeIn = (hash: string): string | null => /^#with=([a-z0-9]{16})$/.exec(hash)?.[1] ?? null
