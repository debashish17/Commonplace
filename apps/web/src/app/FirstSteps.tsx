import { useState } from 'react'
import { useAdminPage } from '../access/AdminSection'
import { loadClients, loadInvites, loadPeople, loadRooms, useClientPick, useRecords } from '../access/data'
import { useAuth } from '../auth/store'
import { useApp } from './store'

const key = (id: string) => `commonplace.firststeps.${id}`

/** Workspace Home, above the chat: a new office is empty, and its admin sees what to do first, until it is done or put away. */
export default function FirstSteps() {
  const me = useAuth((s) => s.me)
  return me?.role === 'admin' ? <Steps key={me.id} me={me.id} /> : null
}

function Steps({ me }: { me: string }) {
  const clients = useRecords(loadClients).data
  const people = useRecords(loadPeople).data
  const invites = useRecords(loadInvites).data
  const rooms = useRecords(loadRooms).data
  const setSection = useApp((s) => s.setSection)
  const [away, setAway] = useState(() => localStorage.getItem(key(me)) !== null)
  if (away || !clients || !people || !invites || !rooms) return null
  const admin = (page: 'people' | 'records') => { useAdminPage.getState().open(page); setSection('admin') }
  const steps = [
    { label: 'Add your first client', done: clients.length > 0, go: () => { useClientPick.setState({ adding: true }); setSection('clients') } },
    { label: 'Invite your team', done: people.some((p) => p.id !== me && !p.isDemo) || invites.length > 0, go: () => admin('people') },
    { label: 'Give a client its own room', done: rooms.length > 0, go: () => admin('records') },
  ]
  if (steps.every((s) => s.done)) return null
  return (
    <section className="first-steps" aria-label="First steps">
      <header><h2>Set up your office</h2><button aria-label="Put away" onClick={() => { localStorage.setItem(key(me), '1'); setAway(true) }}>×</button></header>
      <ol>
        {steps.map((s, i) => (
          <li key={s.label}>
            <button className={s.done ? 'step done' : 'step'} disabled={s.done} onClick={s.go}>
              <span className="step-n" aria-hidden="true">{s.done ? '✓' : i + 1}</span>{s.label}{s.done && <span className="sr-only">, done</span>}
            </button>
          </li>
        ))}
      </ol>
      <p className="mut">Then hold a business call in the client's room: Ada takes the notes and proposes the changes.</p>
    </section>
  )
}
