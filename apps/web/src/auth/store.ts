import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js'
import { create } from 'zustand'
import { DemoSession, Role, type DemoKey } from '@office/shared'
import { serverUrl } from '../net/room'

/**
 * Sign-in (M3). The browser holds only the public anon key; the database's row-level security
 * decides what each person reads, and the room reads their role from the verified token.
 * Without Supabase settings (or with `?name=` in development) the old name join is used.
 */
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
export const supabase: SupabaseClient | null = url && anonKey ? createClient(url, anonKey) : null

export type Me = { id: string; name: string; email: string | null; role: Role; isOwner: boolean; isDemo: boolean }
type Phase = 'loading' | 'name' | 'signedOut' | 'checking' | 'refused' | 'signedIn'

type AuthState = {
  phase: Phase
  /** "Try the demo" is on (the server has the seeded demo people). */
  demo: boolean
  session: Session | null
  me: Me | null
  error: string | null
}

export const useAuth = create<AuthState>(() => ({ phase: 'loading', demo: false, session: null, me: null, error: null }))

const devName = import.meta.env.DEV && typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('name')

/** Decide how this page signs in, then follow the session. Call once at startup. */
export async function startAuth(): Promise<void> {
  const config = await fetch(`${serverUrl()}/auth/config`).then((r) => r.json() as Promise<{ signIn: boolean; demo: boolean }>).catch(() => null)
  if (devName || !supabase || !config?.signIn) {
    useAuth.setState({ phase: 'name' })
    return
  }
  useAuth.setState({ demo: config.demo })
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
  if (!data.session) useAuth.setState({ phase: 'signedOut' })
}

async function claim(session: Session): Promise<void> {
  useAuth.setState({ phase: 'checking', error: null })
  const name = (session.user.user_metadata?.name as string | undefined) ?? null
  const { data, error } = await supabase!.rpc('claim_membership', { display_name: name })
  if (error || !data) {
    useAuth.setState({
      phase: 'refused',
      error: /not invited/.test(error?.message ?? '') ? 'This email has not been invited to the office yet. Ask an admin for an invite.' : 'Could not check your membership. Try again.',
    })
    return
  }
  const row = data as { id: string; name: string; email: string | null; role: string; is_owner: boolean; is_demo: boolean }
  useAuth.setState({
    phase: 'signedIn',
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
    useAuth.setState({ error: 'The demo sign-in did not work. Is the local database running (pnpm db:start)?' })
    return
  }
  const { error } = await supabase!.auth.setSession(parsed.data)
  if (error) useAuth.setState({ error: 'The demo sign-in did not work.' })
}

/** A sign-in link by email (magic link). Locally the mail lands in the inbox at :54324. */
export async function sendLink(email: string): Promise<boolean> {
  useAuth.setState({ error: null })
  const { error } = await supabase!.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin } })
  if (error) useAuth.setState({ error: error.message })
  return !error
}

/** Switch person (demo) or sign out: the office connection belongs to one person, so reload. */
export async function signOut(): Promise<void> {
  await supabase?.auth.signOut()
  window.location.reload()
}

export async function switchDemo(person: DemoKey): Promise<void> {
  await supabase?.auth.signOut()
  await signInDemo(person)
  window.location.reload()
}
