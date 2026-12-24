import { create } from 'zustand'
import { canChangeEveryday, canChangeImportant } from '@office/shared'
import { useAuth, type Me } from '../auth/store'
import ChangeCard from './ChangeCard'
import { accessOf, loadChanges, loadClients, loadMeetings, loadPeople, useRecords, type Change, type ClientRow } from './data'
import { TopicPlacer } from './MeetingsSection'

/** Approvals (M4): the changes you may decide, the ones waiting on others, and the history. */
type Filter = 'mine' | 'others' | 'topics' | 'history'
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'mine', label: 'Needs me' },
  { id: 'others', label: 'Waiting on others' },
  { id: 'topics', label: 'Unassigned topics' },
  { id: 'history', label: 'History' },
]
const useFilter = create<{ filter: Filter; set: (f: Filter) => void }>((set) => ({ filter: 'mine', set: (filter) => set({ filter }) }))

function mayDecide(me: Me, clients: ClientRow[], change: Change): boolean {
  const client = clients.find((c) => c.id === change.clientId)
  if (!client) return false
  const access = accessOf(client, me.id)
  return change.kind === 'important' ? canChangeImportant(me.role, access) : canChangeEveryday(me.role, access)
}

/** How many pending changes you may decide (the rail badge). */
export function useNeedsMe(): number {
  const me = useAuth((s) => s.me)
  const changes = useRecords(loadChanges).data ?? []
  const clients = useRecords(loadClients).data ?? []
  if (!me) return 0
  return changes.filter((c) => c.status === 'pending' && mayDecide(me, clients, c)).length
}

export function ApprovalsSidebar() {
  const filter = useFilter((s) => s.filter)
  const set = useFilter((s) => s.set)
  const needs = useNeedsMe()
  return (
    <>
      {FILTERS.map((f) => (
        <button key={f.id} className={f.id === filter ? 'it on' : 'it'} onClick={() => set(f.id)}>
          <span className="it-text">{f.label}</span>
          {f.id === 'mine' && needs > 0 && <span className="rail-badge inline">{needs}</span>}
        </button>
      ))}
    </>
  )
}

/** M5: meeting topics nobody could place on a client; place one and its proposals wait here. */
function UnassignedTopics({ clients }: { clients: ClientRow[] }) {
  const meetings = useRecords(loadMeetings).data
  const topics = (meetings ?? []).flatMap((m) => m.topics.filter((t) => !t.clientId).map((t) => ({ t, m })))
  return (
    <div className="placeholder approvals">
      <h2>Unassigned topics</h2>
      <p className="mut">Parts of business meetings that did not clearly belong to a client. Place one on a client: it lands on that client's timeline, and its proposed changes wait for approval.</p>
      {meetings === null ? <p className="mut">Loading…</p> : topics.length === 0 ? <p className="mut">Nothing to place.</p> : topics.map(({ t, m }) => (
        <article key={t.id} className="topic" aria-label={`Topic ${t.title}`}>
          <header><strong>{t.title}</strong><TopicPlacer topic={t} clients={clients} /></header>
          <p className="mut">{t.summary}</p>
          <p className="mut">{new Date(m.endedAt).toLocaleString()} · {t.proposals} proposed change{t.proposals === 1 ? '' : 's'}</p>
        </article>
      ))}
    </div>
  )
}

export function ApprovalsMain() {
  const me = useAuth((s) => s.me)
  const filter = useFilter((s) => s.filter)
  const changes = useRecords(loadChanges).data
  const clients = useRecords(loadClients).data ?? []
  const people = useRecords(loadPeople).data ?? []
  if (!me) return <div className="placeholder"><h2>Approvals</h2><p className="mut">Sign in to see approvals.</p></div>
  if (me.role === 'guest') return <div className="placeholder"><h2>Approvals</h2><p className="mut">Guests do not approve record changes.</p></div>
  const nameOf = (id: string | null) => people.find((p) => p.id === id)?.name ?? (id ? 'Someone' : 'Nobody')
  const clientName = (id: string) => clients.find((c) => c.id === id)?.name ?? 'A client'
  if (filter === 'topics') return <UnassignedTopics clients={clients} />
  const shown = (changes ?? []).filter((c) =>
    filter === 'history' ? c.status !== 'pending' : c.status === 'pending' && mayDecide(me, clients, c) === (filter === 'mine'))
  const title = FILTERS.find((f) => f.id === filter)?.label
  return (
    <div className="placeholder approvals">
      <h2>{title}</h2>
      <p className="mut">Everyday changes (task status, notes, promises, owners) are approved by anyone on the team; dates, milestones, client status and deletions by the Lead or an admin.</p>
      {changes === null ? <p className="mut">Loading…</p> : shown.length === 0 ? (
        <p className="mut">{filter === 'mine' ? 'Nothing needs you right now.' : filter === 'others' ? 'Nothing is waiting on anyone else.' : 'No decisions yet.'}</p>
      ) : shown.map((c) => <ChangeCard key={c.id} change={c} clientName={clientName(c.clientId)} canDecide={mayDecide(me, clients, c)} nameOf={nameOf} />)}
    </div>
  )
}
