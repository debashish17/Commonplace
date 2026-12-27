import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js'
import { create } from 'zustand'
import { DISPLAY_NAME_MAX, DemoSession, Role, inDemoCopy, type AuthConfig, type DemoKey } from '@office/shared'
import type { JoinAs } from '../net/room'
import { serverUrl } from '../net/server'
import { CONSENT_PAGE } from '../entry/route'
import { useNet } from '../net/state'
import { countSignIn } from '../entry/count'

/**
 * Sign-in (M3). The browser holds only the public anon key; the database's row-level security
 * decides what each person reads, and the room reads their role from the verified token.
 * Without Supabase settings (or with `?name=` in development) the old name join is used.
 */
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
export const supabase: SupabaseClient | null = url && anonKey ? createClient(url, anonKey) : null

export type Me = { id: string; name: string; email: string | null; role: Role; isOwner: boolean; isDemo: boolean }
/** "waiting": the server does not answer. "naming": signed in for the first time, before anyone has seen you: what should people call you? */
type Phase = 'loading' | 'waiting' | 'name' | 'signedOut' | 'checking' | 'refused' | 'noOffice' | 'naming' | 'signedIn'

type AuthState = {
  phase: Phase
  /** Refused only because the question failed: asking again may do. */
  again: boolean
  /** Visitors can try the demo here, in a copy of their own. */
  demo: boolean
  /** The four seeded people can be entered as they are (development). */
  people: boolean
  /** "Continue with Google" is turned on at Supabase. */
  google: boolean
  session: Session | null
  me: Me | null
  error: string | null
}

export const useAuth = create<AuthState>(() => ({ phase: 'loading', again: false, demo: false, people: false, google: false, session: null, me: null, error: null }))

/** Guests have rooms, calls and chat. Records, meeting notes, the brain and Ada are the team's (Q44, Q49). */
export const useGuest = () => useAuth((s) => s.me?.role === 'guest')

const devName = import.meta.env.DEV && typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('name')

/** How this office signs people in. While its server starts or is updated nobody answers, and a visitor waits. */
async function officeConfig(): Promise<AuthConfig> {
  for (;;) {
    try {
      return await (await fetch(`${serverUrl()}/auth/config`)).json()
    } catch {
      useAuth.setState({ phase: 'waiting' })
      await new Promise((again) => setTimeout(again, 2000))
    }
  }
}

/** Decide how this page signs in, then follow the session. Call once at startup. */
export async function startAuth(): Promise<void> {
  const config = devName || !supabase ? null : await officeConfig()
  if (!supabase || !config?.signIn) {
    useAuth.setState({ phase: 'name' })
    return
  }
  useAuth.setState({ demo: config.demo, people: config.people })
  void googleOn().then((google) => useAuth.setState({ google }))
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' || !session) {
      useAuth.setState({ phase: 'signedOut', session: null, me: null })
      return
    }
    const known = useAuth.getState().session?.user.id === session.user.id
    useAuth.setState({ session })
    // Token refreshes keep the same person; only a new person needs their membership looked up.
    if (!known || !useAuth.getState().me) void claim(session)
  })
  const { data } = await supabase.auth.getSession()
  if (!data.session) useAuth.setState({ phase: 'signedOut', error: linkError })
}

/** An emailed link that no longer works comes back with the reason in the address. */
const linkError = typeof window === 'undefined' ? null
  : window.location.hash.includes('error_description=') ? 'That sign-in link has expired, or was used before. Ask for a new one.'
  : window.location.search.includes('error_description=') ? 'Google did not sign you in. Try again, or use a link by email.'
  : null

/** Who to join the office as, with a sign-in that is still good; null when signed out. */
export async function credentials(): Promise<JoinAs | null> {
  if (!supabase) return null
  const { data, error } = await supabase.auth.getSession()
  if (error) throw error
  return data.session ? { accessToken: data.session.access_token, userId: data.session.user.id } : null
}

// An admin changed your role while you are here: the pages follow at once, as the rooms do.
useNet.subscribe((s, before) => {
  const { me } = useAuth.getState()
  if (s.pass && s.pass !== before.pass && me && me.role !== s.pass.role) useAuth.setState({ me: { ...me, role: s.pass.role } })
})

const namedKey = (id: string) => `commonplace.named.${id}`
/** Joining without a name takes the start of your email address; until you choose, that is only a stand-in. */
const neverNamed = (row: { id: string; name: string; email: string | null; is_demo: boolean }) =>
  !row.is_demo && row.name === (row.email ?? '').split('@')[0].slice(0, DISPLAY_NAME_MAX) && !localStorage.getItem(namedKey(row.id))

/** "maya.patel" -> "Maya Patel": a first guess at a name, to correct. */
export const guessName = (mail: string | null) =>
  (mail ?? '').split('@')[0].split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ').slice(0, DISPLAY_NAME_MAX)

/** Change what people call you. Resolves to an error message or null. */
export async function saveName(name: string): Promise<string | null> {
  const { me } = useAuth.getState()
  if (!supabase || !me) return 'Sign in first.'
  const { error } = await supabase.rpc('set_my_name', { new_name: name.trim() })
  if (error) return `Use a name of 1 to ${DISPLAY_NAME_MAX} characters.`
  localStorage.setItem(namedKey(me.id), '1')
  useAuth.setState({ phase: 'signedIn', me: { ...me, name: name.trim() } })
  return null
}

/** Whose membership is being looked up: an opened link is reported twice, and asked about once. */
let claiming: string | null = null

async function claim(session: Session): Promise<void> {
  if (claiming === session.user.id) return
  claiming = session.user.id
  try {
    await lookUp(session)
  } finally {
    claiming = null
  }
}

/** Ask again after a lookup that failed. */
export const claimAgain = () => { const { session } = useAuth.getState(); if (session) void claim(session) }

/** Why somebody whose demo has ended is not let in. */
export const demoOver = 'This demo office has closed.'

async function lookUp(session: Session): Promise<void> {
  useAuth.setState({ phase: 'checking', error: null })
  // not the demo's own accounts: those are counted as demos
  if (!inDemoCopy(session.user.email)) countSignIn(session.user.id, String(session.user.app_metadata?.provider ?? 'email'))
  const name = (session.user.user_metadata?.name as string | undefined) ?? null
  const { data, error } = await supabase!.rpc('claim_membership', { display_name: name })
  if (error || !data) {
    const refused = inDemoCopy(session.user.email) && /has ended|not invited/.test(error?.message ?? '') ? demoOver
      : /not invited/.test(error?.message ?? '') ? notInvited
      : /email link/.test(error?.message ?? '') ? 'To join, open the sign-in link we email you: it shows that the address is yours.'
      : null
    // Signed in, with no office yet: what they can do now (SignInScreen's NoOffice), not a dead end.
    if (refused === notInvited) { useAuth.setState({ phase: 'noOffice', again: false, error: null }); return }
    useAuth.setState({ phase: 'refused', again: !refused, error: refused ?? 'The office did not answer. Try again in a moment.' })
    return
  }
  const row = data as { id: string; name: string; email: string | null; role: string; is_owner: boolean; is_demo: boolean }
  useAuth.setState({
    phase: neverNamed(row) ? 'naming' : 'signedIn',
    me: { id: row.id, name: row.name, email: row.email, role: Role.parse(row.role), isOwner: row.is_owner, isDemo: row.is_demo },
  })
}

/** "Try the demo": the server signs in as the chosen demo person and hands back the session. */
export async function signInDemo(person: DemoKey): Promise<void> {
  useAuth.setState({ error: null })
  const res = await fetch(`${serverUrl()}/auth/demo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ person }),
  }).catch(() => null)
  const parsed = res?.ok ? DemoSession.safeParse(await res.json()) : null
  if (!parsed?.success) {
    useAuth.setState({ error: res?.status === 429 ? 'Too many tries at once. Wait a minute and try again.' : `The demo sign-in did not work. Try again in a moment.${import.meta.env.DEV ? ' Is the local database running (pnpm db:start)?' : ''}` })
    return
  }
  const { error } = await supabase!.auth.setSession(parsed.data)
  if (error) useAuth.setState({ error: 'The demo sign-in did not work.' })
}

const notInvited = 'This email has not been invited to an office yet.'

/** Whether Supabase offers Google here: its public settings say, with the public key. */
async function googleOn(): Promise<boolean> {
  try {
    const res = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: anonKey ?? '' } })
    return Boolean(((await res.json()) as { external?: { google?: boolean } }).external?.google)
  } catch {
    return false
  }
}

/** Where a sign-in comes back to: the consent page for a connector, else the office. */
const backTo = () => (window.location.pathname === CONSENT_PAGE ? window.location.href : `${window.location.origin}/office`)

/** "Continue with Google": Google says who you are, so no email is sent (2026-12-28). */
export async function signInWithGoogle(): Promise<void> {
  useAuth.setState({ error: null })
  const { error } = await supabase!.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: backTo() } })
  if (error) useAuth.setState({ error: 'Google sign-in did not start. Try again, or use a link by email.' })
}

/** A sign-in link by email (magic link). Locally the mail lands in the inbox at :54324. */
export async function sendLink(email: string): Promise<boolean> {
  useAuth.setState({ error: null })
  const { error } = await supabase!.auth.signInWithOtp({ email, options: { emailRedirectTo: backTo() } })
  if (error) useAuth.setState({ error: error.message })
  return !error
}

/** What to do before this page becomes somebody else's: the office registers here how to leave it. */
export const beforeLeaving = new Set<() => Promise<unknown>>()
export const leaveFirst = async (): Promise<void> => {
  await Promise.race([Promise.all([...beforeLeaving].map((leave) => leave().catch(() => {}))), new Promise((enough) => setTimeout(enough, 1000))])
}

/** Out, to the front page. The office connection belongs to one person, so the page starts anew. */
export async function signOut(to = '/'): Promise<void> {
  await leaveFirst()
  await supabase?.auth.signOut()
  window.location.assign(to)
}

/** Another of the four seeded people (development). */
export async function switchDemo(person: DemoKey): Promise<void> {
  await leaveFirst()
  await supabase?.auth.signOut()
  await signInDemo(person)
  window.location.replace('/office') // somebody else comes in at the office, not where the last one was
}
