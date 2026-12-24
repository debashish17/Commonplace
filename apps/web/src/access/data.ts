import { useCallback, useEffect, useState } from 'react'
import { create } from 'zustand'
import { Role, type ClientAccess } from '@office/shared'
import { supabase, useAuth } from '../auth/store'

/**
 * Records the signed-in person may read (M3). Every query runs as them: row-level security
 * filters what comes back, and every change is a database function that checks who asks.
 */
export type TeamMember = { personId: string; isLead: boolean }
export type ClientRow = {
  id: string
  name: string
  status: string
  isPrivate: boolean
  team: TeamMember[]
  projects: { id: string; name: string }[]
}
export type PersonRow = { id: string; name: string; email: string | null; role: Role; isOwner: boolean; isDemo: boolean }
export type InviteRow = { email: string; role: Role }
export type GuestRoom = { personId: string; zoneId: string }

/** Your place on a client, as the shared rules take it. */
export function accessOf(client: ClientRow, me: string | undefined): ClientAccess {
  const mine = client.team.find((t) => t.personId === me)
  return { isPrivate: client.isPrivate, mine: mine ? (mine.isLead ? 'lead' : 'team') : null }
}

type Loaded<T> = { data: T | null; error: string | null; reload: () => void }

function useLoad<T>(load: () => Promise<T>, key: string): Loaded<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((t) => t + 1), [])
  useEffect(() => {
    let live = true
    load().then(
      (d) => { if (live) { setData(d); setError(null) } },
      (e: unknown) => { if (live) setError(e instanceof Error ? e.message : 'could not load') },
    )
    return () => { live = false }
  }, [tick, key, load])
  return { data, error, reload }
}

const must = <T,>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message)
  return r.data as T
}

export async function loadClients(): Promise<ClientRow[]> {
  if (!supabase) return []
  const rows = must(await supabase.from('clients')
    .select('id, name, status, is_private, client_team(person_id, is_lead), projects(id, name)')
    .order('name'))
  return (rows as { id: string; name: string; status: string; is_private: boolean; client_team: { person_id: string; is_lead: boolean }[]; projects: { id: string; name: string }[] }[])
    .map((r) => ({
      id: r.id,
      name: r.name,
      status: r.status,
      isPrivate: r.is_private,
      team: r.client_team.map((t) => ({ personId: t.person_id, isLead: t.is_lead })),
      projects: r.projects,
    }))
}

export async function loadPeople(): Promise<PersonRow[]> {
  if (!supabase) return []
  const rows = must(await supabase.rpc('people_directory')) as { id: string; name: string; email: string | null; role: string; is_owner: boolean; is_demo: boolean }[]
  return rows.map((r) => ({ id: r.id, name: r.name, email: r.email, role: Role.parse(r.role), isOwner: r.is_owner, isDemo: r.is_demo }))
}

export async function loadInvites(): Promise<InviteRow[]> {
  if (!supabase) return []
  return (must(await supabase.from('invites').select('email, role').order('created_at')) as InviteRow[])
}

export async function loadGuestRooms(): Promise<GuestRoom[]> {
  if (!supabase) return []
  const rows = must(await supabase.from('guest_rooms').select('person_id, zone_id')) as { person_id: string; zone_id: string }[]
  return rows.map((r) => ({ personId: r.person_id, zoneId: r.zone_id }))
}

/** Records change when anyone saves; a shared counter lets every view reload after a change. */
const useVersion = create<{ v: number }>(() => ({ v: 0 }))
export const changed = () => useVersion.setState((s) => ({ v: s.v + 1 }))

export function useRecords<T>(load: () => Promise<T>): Loaded<T> {
  const v = useVersion((s) => s.v)
  const who = useAuth((s) => s.me?.id)
  return useLoad(load, `${v}:${who ?? ""}`)
}

/** Run a checked change; resolves to an error message or null. */
export async function act(fn: string, args: Record<string, unknown>): Promise<string | null> {
  if (!supabase) return 'Sign-in is off.'
  const { error } = await supabase.rpc(fn, args)
  if (error) return /forbidden/.test(error.message) ? "You can't make that change." : error.message
  changed()
  return null
}

/** The client open in the Clients section. */
export const useClientPick = create<{ id: string | null; pick: (id: string) => void }>((set) => ({
  id: null,
  pick: (id) => set({ id }),
}))
