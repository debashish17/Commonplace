import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import {
  ChangeRequest,
  Role,
  dayIn,
  shortDate,
  zoneDisplayName,
  type ChangeAction,
  type ChangeKind,
  type ChangeStatus,
  type ChangeTarget,
  type ClientAccess,
  type MilestoneStatus,
  type PromiseStatus,
  type TaskStatus,
} from '@office/shared'
import { supabase, useAuth } from '../auth/store'
import { changedHands, forgetChannel, recordListeners, roomName, send, useNet } from '../net/room'
import { sentence } from '../net/server'
import { lastAnswer, sharedAnswer, watchAnswers } from './kept'

/**
 * Records the signed-in person may read (M3, M4). Every query runs as them: row-level security
 * filters what comes back, and every change is a database function that checks who asks.
 */
export type TeamMember = { personId: string; isLead: boolean }
export type ClientRow = {
  id: string
  name: string
  status: string
  isPrivate: boolean
  contact: { name: string | null; role: string | null; email: string | null }
  team: TeamMember[]
  projects: { id: string; name: string }[]
}
export type PersonRow = { id: string; name: string; email: string | null; role: Role; isOwner: boolean; isDemo: boolean }
export type InviteRow = { email: string; role: Role }
export type GuestRoom = { personId: string; zoneId: string }
export type RoomRecord = { zoneId: string; clientId: string | null; projectId: string | null; since: string }

export type Milestone = { id: string; projectId: string; name: string; dueDate: string | null; status: MilestoneStatus }
export type Task = { id: string; projectId: string; title: string; ownerId: string | null; dueDate: string | null; status: TaskStatus; note: string | null }
export type Promise_ = { id: string; clientId: string; text: string; ownerId: string | null; dueDate: string | null; status: PromiseStatus }
export type TimelineItem = { id: string; clientId: string; projectId: string | null; kind: string; text: string; actorId: string | null; at: string }
export type Change = {
  id: string
  clientId: string
  target: ChangeTarget
  action: ChangeAction
  targetId: string | null
  /** The values it sets, and the record as it was when it was proposed. */
  fields: Record<string, string | null>
  before: Record<string, unknown> | null
  summary: string
  /** The words it came from, for one taken from a meeting or asked of Ada. */
  quote: string | null
  kind: ChangeKind
  status: ChangeStatus
  source: string
  proposedBy: string | null
  decidedBy: string | null
  /** Whoever corrected the values before approving. */
  editedBy: string | null
  /** M12: the connector it was proposed through, and the one it was decided through ("Claude"). */
  via: string | null
  decidedVia: string | null
  createdAt: string
  decidedAt: string | null
  meetingId: string | null
}
/** `waiting`: the changes to this client nobody has decided yet. */
export type ClientRecords = { milestones: Milestone[]; tasks: Task[]; promises: Promise_[]; timeline: TimelineItem[]; waiting: Change[] }

/** "24 Dec" for a moment, in this browser's time zone: the day it was for whoever is looking. */
export const dayOf = (at: string): string => shortDate(dayIn(Intl.DateTimeFormat().resolvedOptions().timeZone, new Date(at)))

/** Your place on a client, as the shared rules take it. */
export function accessOf(client: ClientRow, me: string | undefined): ClientAccess {
  const mine = client.team.find((t) => t.personId === me)
  return { isPrivate: client.isPrivate, mine: mine ? (mine.isLead ? 'lead' : 'team') : null }
}

const must = <T,>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message)
  return r.data as T
}

type Raw = Record<string, unknown>
const s = (v: unknown) => (v == null ? null : String(v))

export async function loadClients(): Promise<ClientRow[]> {
  if (!supabase) return []
  const rows = must(await supabase.from('clients')
    .select('id, name, status, is_private, contact_name, contact_role, contact_email, client_team(person_id, is_lead), projects(id, name)')
    .order('name')) as Raw[]
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    status: String(r.status),
    isPrivate: Boolean(r.is_private),
    contact: { name: s(r.contact_name), role: s(r.contact_role), email: s(r.contact_email) },
    team: (r.client_team as Raw[]).map((t) => ({ personId: String(t.person_id), isLead: Boolean(t.is_lead) })),
    projects: (r.projects as { id: string; name: string }[]).sort((a, b) => a.name.localeCompare(b.name)),
  }))
}

export async function loadPeople(): Promise<PersonRow[]> {
  if (!supabase) return []
  const rows = must(await supabase.rpc('people_directory')) as Raw[]
  return rows.map((r) => ({ id: String(r.id), name: String(r.name), email: s(r.email), role: Role.parse(r.role), isOwner: Boolean(r.is_owner), isDemo: Boolean(r.is_demo) }))
}

export async function loadInvites(): Promise<InviteRow[]> {
  if (!supabase) return []
  return (must(await supabase.from('invites').select('email, role').order('created_at')) as InviteRow[])
}

export async function loadGuestRooms(): Promise<GuestRoom[]> {
  if (!supabase) return []
  const rows = must(await supabase.from('guest_rooms').select('person_id, zone_id')) as Raw[]
  return rows.map((r) => ({ personId: String(r.person_id), zoneId: String(r.zone_id) }))
}

let lastRooms: RoomRecord[] | null = null
export async function loadRooms(): Promise<RoomRecord[]> {
  if (!supabase) return []
  const rows = must(await supabase.from('room_records').select('zone_id, client_id, project_id, since')) as Raw[]
  const rooms = rows.map((r) => ({ zoneId: String(r.zone_id), clientId: s(r.client_id), projectId: s(r.project_id), since: String(r.since) }))
  if (lastRooms) for (const zone of changedHands(lastRooms, rooms)) forgetChannel(`room:${zone}`)
  lastRooms = rooms
  return rooms
}

/** Whose room it is, as far as you may see: `client` is missing for one that is private to others. */
export function useRoomRecord(zoneId: string | null): { client?: ClientRow; project?: { id: string; name: string } } | null {
  const rooms = useRecords(loadRooms).data
  const clients = useRecords(loadClients).data
  const room = rooms?.find((r) => r.zoneId === zoneId)
  if (!room) return null
  const client = clients?.find((c) => c.id === room.clientId || c.projects.some((p) => p.id === room.projectId))
  return { client, project: client?.projects.find((p) => p.id === room.projectId) }
}

const toChange = (r: Raw): Change => ({
  id: String(r.id),
  clientId: String(r.client_id),
  target: r.target as ChangeTarget,
  action: r.action as ChangeAction,
  targetId: s(r.target_id),
  fields: (r.fields ?? {}) as Record<string, string | null>,
  before: (r.before ?? null) as Record<string, unknown> | null,
  summary: String(r.summary),
  quote: s(r.quote),
  kind: r.kind as ChangeKind,
  status: r.status as ChangeStatus,
  source: String(r.source),
  proposedBy: s(r.proposed_by),
  decidedBy: s(r.decided_by),
  editedBy: s(r.edited_by),
  via: s(r.via),
  decidedVia: s(r.decided_via),
  createdAt: String(r.created_at),
  decidedAt: s(r.decided_at),
  meetingId: s(r.meeting_id),
})

const CHANGE_COLUMNS = 'id, client_id, target, action, target_id, fields, before, summary, quote, kind, status, source, proposed_by, decided_by, edited_by, via, decided_via, created_at, decided_at, meeting_id'

/** Everything recorded for one client you may see; projects come with the client row. */
export async function loadClientRecords(clientId: string, projectIds: string[]): Promise<ClientRecords> {
  if (!supabase) return { milestones: [], tasks: [], promises: [], timeline: [], waiting: [] }
  const [m, t, p, tl, ch] = await Promise.all([
    supabase.from('milestones').select('id, project_id, name, due_date, status').in('project_id', projectIds).order('due_date', { nullsFirst: false }),
    supabase.from('tasks').select('id, project_id, title, owner_id, due_date, status, note').in('project_id', projectIds).order('created_at'),
    supabase.from('promises').select('id, client_id, text, owner_id, due_date, status').eq('client_id', clientId).order('created_at'),
    supabase.from('timeline').select('id, client_id, project_id, kind, text, actor_id, at').eq('client_id', clientId).order('at', { ascending: false }).limit(30),
    supabase.from('changes').select(CHANGE_COLUMNS).eq('client_id', clientId).eq('status', 'pending').order('created_at'),
  ])
  return {
    milestones: (must(m) as Raw[]).map((r) => ({ id: String(r.id), projectId: String(r.project_id), name: String(r.name), dueDate: s(r.due_date), status: r.status as MilestoneStatus })),
    tasks: (must(t) as Raw[]).map((r) => ({ id: String(r.id), projectId: String(r.project_id), title: String(r.title), ownerId: s(r.owner_id), dueDate: s(r.due_date), status: r.status as TaskStatus, note: s(r.note) })),
    promises: (must(p) as Raw[]).map((r) => ({ id: String(r.id), clientId: String(r.client_id), text: String(r.text), ownerId: s(r.owner_id), dueDate: s(r.due_date), status: r.status as PromiseStatus })),
    timeline: (must(tl) as Raw[]).map((r) => ({ id: String(r.id), clientId: String(r.client_id), projectId: s(r.project_id), kind: String(r.kind), text: String(r.text), actorId: s(r.actor_id), at: String(r.at) })),
    waiting: (must(ch) as Raw[]).map(toChange),
  }
}

/** Changes across every client you may see: pending first, then the latest decided. */
export async function loadChanges(): Promise<Change[]> {
  if (!supabase) return []
  const [pending, decided] = await Promise.all([
    supabase.from('changes').select(CHANGE_COLUMNS).eq('status', 'pending').order('created_at'),
    supabase.from('changes').select(CHANGE_COLUMNS).neq('status', 'pending').order('decided_at', { ascending: false }).limit(40),
  ])
  return [...(must(pending) as Raw[]), ...(must(decided) as Raw[])].map(toChange)
}

/** What one meeting proposed, decided or not. */
export async function loadMeetingChanges(meetingId: string): Promise<Change[]> {
  if (!supabase) return []
  return (must(await supabase.from('changes').select(CHANGE_COLUMNS).eq('meeting_id', meetingId).order('created_at')) as Raw[]).map(toChange)
}

export type Topic = { id: string; meetingId: string; clientId: string | null; title: string; summary: string; lines: number[]; proposals: number }
/** `summary` is of the whole meeting; null when part of it was about a client you may not see. */
export type Meeting = { id: string; zoneId: string | null; startedAt: string; endedAt: string; attendees: string[]; summary: string | null; extractor: string; topics: Topic[] }

/** A meeting's room, or who was on the call. A room that was given to a client only later goes by its own name. */
export function meetingTitle(m: Pick<Meeting, 'zoneId' | 'startedAt' | 'attendees'>, rooms: RoomRecord[], nameOf: (id: string) => string): string {
  if (m.zoneId) {
    const later = rooms.some((r) => r.zoneId === m.zoneId && Date.parse(r.since) > Date.parse(m.startedAt))
    return later ? zoneDisplayName(m.zoneId) : roomName(m.zoneId)
  }
  const names = m.attendees.map(nameOf).filter((n) => n !== 'Someone')
  return names.length ? `Call: ${names.join(', ')}` : 'Call'
}

/** Meetings you may see (M5), with the topics you may see; transcripts load separately (stricter). */
export async function loadMeetings(): Promise<Meeting[]> {
  if (!supabase) return []
  const rows = must(await supabase.from('meetings')
    .select('id, zone_id, started_at, ended_at, attendees, extractor, meeting_summaries(text), meeting_topics(id, meeting_id, client_id, title, summary, lines, proposals)')
    .order('ended_at', { ascending: false }).limit(50)) as Raw[]
  return rows.map((r) => ({
    id: String(r.id),
    zoneId: s(r.zone_id),
    startedAt: String(r.started_at),
    endedAt: String(r.ended_at),
    attendees: (r.attendees as string[]) ?? [],
    summary: s((r.meeting_summaries as Raw | null)?.text),
    extractor: String(r.extractor),
    topics: ((r.meeting_topics as Raw[]) ?? []).map((t) => ({
      id: String(t.id), meetingId: String(t.meeting_id), clientId: s(t.client_id), title: String(t.title), summary: String(t.summary),
      lines: (t.lines as number[]) ?? [], proposals: ((t.proposals as unknown[]) ?? []).length,
    })),
  }))
}

export type BrainKind = 'client' | 'project' | 'person' | 'decision' | 'topic' | 'document'
export type BrainPage = { id: string; kind: BrainKind; title: string; clientId: string | null; updatedAt: string }
export type BrainLine = { id: string; text: string; sourceKind: string; sourceId: string | null; clientId: string | null; author: 'ai' | 'person'; editedBy: string | null; editedAt: string | null }
export type BrainLink = { from: string; to: string }

/** The company brain (M7): the pages and links you may see; lines of one page. */
export async function loadBrain(): Promise<{ pages: BrainPage[]; links: BrainLink[] }> {
  if (!supabase) return { pages: [], links: [] }
  const pages = (must(await supabase.from('brain_pages').select('id, kind, title, client_id, updated_at').order('title')) as Raw[])
    .map((r) => ({ id: String(r.id), kind: r.kind as BrainKind, title: String(r.title), clientId: s(r.client_id), updatedAt: String(r.updated_at) }))
  const links = (must(await supabase.from('brain_links').select('from_page, to_page')) as Raw[]).map((r) => ({ from: String(r.from_page), to: String(r.to_page) }))
  return { pages, links }
}

export async function loadBrainLines(pageId: string): Promise<BrainLine[]> {
  if (!supabase) return []
  return (must(await supabase.from('brain_lines').select('id, text, source_kind, source_id, client_id, author, edited_by, edited_at').eq('page_id', pageId).order('position')) as Raw[])
    .map((r) => ({ id: String(r.id), text: String(r.text), sourceKind: String(r.source_kind), sourceId: s(r.source_id), clientId: s(r.client_id), author: r.author as 'ai' | 'person', editedBy: s(r.edited_by), editedAt: s(r.edited_at) }))
}

/** The brain page of a client, or null before the brain has written one. */
export async function loadBrainPageOf(clientId: string): Promise<string | null> {
  if (!supabase) return null
  return s((must(await supabase.from('brain_pages').select('id').eq('kind', 'client').eq('client_id', clientId)) as Raw[])[0]?.id)
}

export type Line = { speaker: string; text: string }
/** The transcript, or null when you may not read it (attendees, the Lead, admins may). */
export async function loadTranscript(meetingId: string): Promise<Line[] | null> {
  if (!supabase) return null
  const rows = must(await supabase.from('meeting_transcripts').select('lines').eq('meeting_id', meetingId)) as Raw[]
  return rows.length ? (rows[0].lines as Line[]) : null
}

/** Records change when anyone saves; a shared counter lets every view reload after a change. */
const useVersion = create<{ v: number }>(() => ({ v: 0 }))
export const changed = () => useVersion.setState((st) => ({ v: st.v + 1 }))
// Someone else changed records: the room says so (M4).
recordListeners.add(() => changed())
// Back after losing the office, or with other rooms open to you: what you see may have changed.
useNet.subscribe((now, before) => {
  if ((before.lost && !now.lost) || (before.pass && now.pass !== before.pass)) changed()
})

type Loaded<T> = { data: T | null; error: string | null }

/** Loads that failed, by view: shown once for the whole page (`LoadProblem`). */
const useFailing = create<{ views: ReadonlySet<symbol> }>(() => ({ views: new Set() }))
const setFailing = (view: symbol, on: boolean) => useFailing.setState((st) => {
  if (st.views.has(view) === on) return st
  const views = new Set(st.views)
  if (on) views.add(view)
  else views.delete(view)
  return { views }
})
export const useLoadFailed = () => useFailing((st) => st.views.size > 0)

/** Load as the signed-in person; reloads after any change and when `key` changes. A loader without
 *  a key is the same for every view, which then share its answers; one with a key is this view's. */
export function useRecords<T>(load: () => Promise<T>, key = ''): Loaded<T> {
  const v = useVersion((st) => st.v)
  const who = useAuth((st) => st.me?.id)
  const [state, setState] = useState<Loaded<T>>(() => ({ data: key ? null : lastAnswer(load, who), error: null }))
  const latest = useRef(load)
  latest.current = load
  const view = useRef(Symbol('view')).current
  useEffect(() => {
    // Nobody signed in (development name joins): there is nothing they may read.
    if (!who) return setState({ data: null, error: null })
    let live = true
    const show = (data: T) => {
      if (!live) return
      setState((old) => (old.data === data && !old.error ? old : { data, error: null }))
      setFailing(view, false)
    }
    const stop = key ? undefined : watchAnswers(latest.current, show)
    const work = key ? latest.current() : sharedAnswer(latest.current, v, who)
    work.then(show, (e: unknown) => {
      if (!live) return
      setState((old) => ({ data: old.data, error: e instanceof Error ? e.message : 'could not load' }))
      setFailing(view, true)
    })
    return () => { live = false; stop?.() }
  }, [v, who, key, view])
  useEffect(() => () => setFailing(view, false), [view])
  return state
}

/** The database's refusal in plain words. */
export const explain = (message: string): string =>
  /not pending/.test(message) ? 'Someone already decided that one.'
    : /forbidden/.test(message) ? "You can't make that change."
    : /violates check constraint/.test(message) ? 'That is empty, or too long to keep.'
    : /does not fit that record/.test(message) ? 'One of those values does not fit: check the date and the owner.'
    : /failed to fetch|network/i.test(message) ? 'Could not reach the database. Check your connection and try again.'
    : sentence(message)

export type Done<T> = { ok: true; data: T } | { ok: false; error: string }

/** Run a checked office change and return what it made (a new client's id). */
export async function make<T>(fn: string, args: Record<string, unknown>, clientOf?: (data: T) => string | undefined): Promise<Done<T>> {
  if (!supabase) return { ok: false, error: 'Sign-in is off.' }
  const { data, error } = await supabase.rpc(fn, args)
  if (error) return { ok: false, error: explain(error.message) }
  changed()
  const clientId = clientOf?.(data as T)
  if (clientId) send.recordsChanged(clientId)
  return { ok: true, data: data as T }
}

/** Run a checked office change; resolves to an error message or null. */
export async function act(fn: string, args: Record<string, unknown>, clientId?: string): Promise<string | null> {
  const done = await make(fn, args, () => clientId)
  return done.ok ? null : done.error
}

export type Proposed = { ok: true; status: ChangeStatus; kind: ChangeKind } | { ok: false; error: string }

/** Propose a record change: applied at once when you may approve it, otherwise it waits. */
export async function propose(request: ChangeRequest): Promise<Proposed> {
  if (!supabase) return { ok: false, error: 'Sign-in is off.' }
  const parsed = ChangeRequest.safeParse(request)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'bad change' }
  const { data, error } = await supabase.rpc('propose_change', {
    target: parsed.data.target, action: parsed.data.action, target_id: parsed.data.targetId, fields: parsed.data.fields, summary: parsed.data.summary,
  })
  if (error || !data) return { ok: false, error: explain(error?.message ?? 'could not save') }
  const row = data as Raw
  changed()
  send.recordsChanged(String(row.client_id))
  return { ok: true, status: row.status as ChangeStatus, kind: row.kind as ChangeKind }
}

/** Approve or reject; `edited` corrects the change's own values first, and `summary` says so. */
export async function decide(change: Change, approve: boolean, edited?: Record<string, string | null>, summary?: string): Promise<string | null> {
  const done = await make<Raw | null>('decide_change', { change: change.id, approve, edited: edited ?? null, new_summary: summary ?? null }, () => change.clientId)
  if (!done.ok) return done.error
  return done.data?.status === 'stale' ? 'The record changed since this was proposed, so it was not applied.' : null
}

/** The Clients section: the client open in it, and which ones its list shows. */
export type ClientFilter = 'all' | 'mine' | 'at_risk'
type ClientPick = { id: string | null; filter: ClientFilter; query: string; adding: boolean; pick: (id: string) => void }
export const useClientPick = create<ClientPick>((set) => ({
  id: null,
  filter: 'all',
  query: '',
  adding: false,
  pick: (id) => set({ id, adding: false }),
}))

/** The clients a filter and a search leave, open ones first (Q53: All / Mine / At risk). */
export function shownClients(clients: readonly ClientRow[], filter: ClientFilter, query: string, me: string | undefined): ClientRow[] {
  const q = query.trim().toLowerCase()
  return clients
    .filter((c) => filter === 'all' || (filter === 'at_risk' ? c.status === 'at_risk' : c.team.some((t) => t.personId === me)))
    .filter((c) => !q || [c.name, c.contact.name ?? '', ...c.projects.map((p) => p.name)].some((x) => x.toLowerCase().includes(q)))
    .sort((a, b) => Number(a.status === 'closed') - Number(b.status === 'closed') || a.name.localeCompare(b.name))
}

/** The client to talk about first: one you lead, then one you are on, then any that is open. */
export function ownClient(clients: readonly ClientRow[], me: string | undefined): ClientRow | undefined {
  const rank = (c: ClientRow) => (c.team.some((t) => t.personId === me && t.isLead) ? 0 : c.team.some((t) => t.personId === me) ? 1 : 2)
  return clients.filter((c) => c.status !== 'closed').sort((a, b) => rank(a) - rank(b) || b.projects.length - a.projects.length || a.name.localeCompare(b.name))[0]
}
