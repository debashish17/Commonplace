import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import {
  ChangeRequest,
  Role,
  type ChangeKind,
  type ChangeStatus,
  type ChangeTarget,
  type ClientAccess,
  type MilestoneStatus,
  type PromiseStatus,
  type TaskStatus,
} from '@office/shared'
import { supabase, useAuth } from '../auth/store'
import { recordListeners, send } from '../net/room'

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
export type RoomRecord = { zoneId: string; clientId: string | null; projectId: string | null }

export type Milestone = { id: string; projectId: string; name: string; dueDate: string | null; status: MilestoneStatus }
export type Task = { id: string; projectId: string; title: string; ownerId: string | null; dueDate: string | null; status: TaskStatus; note: string | null }
export type Promise_ = { id: string; clientId: string; text: string; ownerId: string | null; dueDate: string | null; status: PromiseStatus }
export type TimelineItem = { id: string; clientId: string; projectId: string | null; kind: string; text: string; actorId: string | null; at: string }
export type Change = {
  id: string
  clientId: string
  target: ChangeTarget
  action: string
  summary: string
  kind: ChangeKind
  status: ChangeStatus
  source: string
  proposedBy: string | null
  decidedBy: string | null
  createdAt: string
  decidedAt: string | null
  meetingId: string | null
}
export type ClientRecords = { milestones: Milestone[]; tasks: Task[]; promises: Promise_[]; timeline: TimelineItem[]; changes: Change[] }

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

export async function loadRooms(): Promise<RoomRecord[]> {
  if (!supabase) return []
  const rows = must(await supabase.from('room_records').select('zone_id, client_id, project_id')) as Raw[]
  return rows.map((r) => ({ zoneId: String(r.zone_id), clientId: s(r.client_id), projectId: s(r.project_id) }))
}

const toChange = (r: Raw): Change => ({
  id: String(r.id),
  clientId: String(r.client_id),
  target: r.target as ChangeTarget,
  action: String(r.action),
  summary: String(r.summary),
  kind: r.kind as ChangeKind,
  status: r.status as ChangeStatus,
  source: String(r.source),
  proposedBy: s(r.proposed_by),
  decidedBy: s(r.decided_by),
  createdAt: String(r.created_at),
  decidedAt: s(r.decided_at),
  meetingId: s(r.meeting_id),
})

const CHANGE_COLUMNS = 'id, client_id, target, action, summary, kind, status, source, proposed_by, decided_by, created_at, decided_at, meeting_id'

/** Everything recorded for one client you may see; projects come with the client row. */
export async function loadClientRecords(clientId: string, projectIds: string[]): Promise<ClientRecords> {
  if (!supabase) return { milestones: [], tasks: [], promises: [], timeline: [], changes: [] }
  const [m, t, p, tl, ch] = await Promise.all([
    supabase.from('milestones').select('id, project_id, name, due_date, status').in('project_id', projectIds).order('due_date', { nullsFirst: false }),
    supabase.from('tasks').select('id, project_id, title, owner_id, due_date, status, note').in('project_id', projectIds).order('created_at'),
    supabase.from('promises').select('id, client_id, text, owner_id, due_date, status').eq('client_id', clientId).order('created_at'),
    supabase.from('timeline').select('id, client_id, project_id, kind, text, actor_id, at').eq('client_id', clientId).order('at', { ascending: false }).limit(30),
    supabase.from('changes').select(CHANGE_COLUMNS).eq('client_id', clientId).order('created_at', { ascending: false }).limit(30),
  ])
  return {
    milestones: (must(m) as Raw[]).map((r) => ({ id: String(r.id), projectId: String(r.project_id), name: String(r.name), dueDate: s(r.due_date), status: r.status as MilestoneStatus })),
    tasks: (must(t) as Raw[]).map((r) => ({ id: String(r.id), projectId: String(r.project_id), title: String(r.title), ownerId: s(r.owner_id), dueDate: s(r.due_date), status: r.status as TaskStatus, note: s(r.note) })),
    promises: (must(p) as Raw[]).map((r) => ({ id: String(r.id), clientId: String(r.client_id), text: String(r.text), ownerId: s(r.owner_id), dueDate: s(r.due_date), status: r.status as PromiseStatus })),
    timeline: (must(tl) as Raw[]).map((r) => ({ id: String(r.id), clientId: String(r.client_id), projectId: s(r.project_id), kind: String(r.kind), text: String(r.text), actorId: s(r.actor_id), at: String(r.at) })),
    changes: (must(ch) as Raw[]).map(toChange),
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

export type Topic = { id: string; meetingId: string; clientId: string | null; title: string; summary: string; lines: number[]; proposals: number }
export type Meeting = { id: string; zoneId: string | null; startedAt: string; endedAt: string; attendees: string[]; summary: string; extractor: string; topics: Topic[] }

/** Meetings you may see (M5): summaries and topics; transcripts load separately (stricter). */
export async function loadMeetings(): Promise<Meeting[]> {
  if (!supabase) return []
  const rows = must(await supabase.from('meetings')
    .select('id, zone_id, started_at, ended_at, attendees, summary, extractor, meeting_topics(id, meeting_id, client_id, title, summary, lines, proposals)')
    .order('ended_at', { ascending: false }).limit(50)) as Raw[]
  return rows.map((r) => ({
    id: String(r.id),
    zoneId: s(r.zone_id),
    startedAt: String(r.started_at),
    endedAt: String(r.ended_at),
    attendees: (r.attendees as string[]) ?? [],
    summary: String(r.summary),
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

type Loaded<T> = { data: T | null; error: string | null }

/** Load as the signed-in person; reloads after any change and when `key` changes. */
export function useRecords<T>(load: () => Promise<T>, key = ''): Loaded<T> {
  const v = useVersion((st) => st.v)
  const who = useAuth((st) => st.me?.id)
  const [state, setState] = useState<Loaded<T>>({ data: null, error: null })
  const latest = useRef(load)
  latest.current = load
  useEffect(() => {
    let live = true
    latest.current().then(
      (data) => { if (live) setState({ data, error: null }) },
      (e: unknown) => { if (live) setState((old) => ({ data: old.data, error: e instanceof Error ? e.message : 'could not load' })) },
    )
    return () => { live = false }
  }, [v, who, key])
  return state
}

const explain = (message: string) =>
  /forbidden/.test(message) ? "You can't make that change." : /not pending/.test(message) ? 'Someone already decided that one.' : message

/** Run a checked office change (admin pages); resolves to an error message or null. */
export async function act(fn: string, args: Record<string, unknown>, clientId?: string): Promise<string | null> {
  if (!supabase) return 'Sign-in is off.'
  const { error } = await supabase.rpc(fn, args)
  if (error) return explain(error.message)
  changed()
  if (clientId) send.recordsChanged(clientId)
  return null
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

export async function decide(change: Change, approve: boolean): Promise<string | null> {
  if (!supabase) return 'Sign-in is off.'
  const { data, error } = await supabase.rpc('decide_change', { change: change.id, approve })
  if (error) return explain(error.message)
  changed()
  send.recordsChanged(change.clientId)
  return (data as Raw | null)?.status === 'stale' ? 'The record changed since this was proposed, so it was not applied.' : null
}

/** The client open in the Clients section. */
export const useClientPick = create<{ id: string | null; pick: (id: string) => void }>((set) => ({
  id: null,
  pick: (id) => set({ id }),
}))
