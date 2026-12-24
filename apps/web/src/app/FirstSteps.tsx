import { useEffect, useState } from 'react'
import { useAdminPage } from '../access/AdminSection'
import { loadClients, loadInvites, loadPeople, loadRooms, useClientPick, useRecords } from '../access/data'
import { useAuth } from '../auth/store'
import { avatar } from '../office/state'
import { useApp } from './store'

const key = (id: string) => `commonplace.firststeps.${id}`

/** A new office is empty: its admin sees what to do first, until it is done or put away. */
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
    { label: 'Invite the people you work with', done: people.some((p) => p.id !== me && !p.isDemo) || invites.length > 0, go: () => admin('people') },
    { label: 'Give a client its own room', done: rooms.length > 0, go: () => admin('records') },
  ]
  if (steps.every((s) => s.done)) return null
  return (
    <section className="first-steps" aria-label="First steps">
      <header><b>Set up your office</b><button aria-label="Put away" onClick={() => { localStorage.setItem(key(me), '1'); setAway(true) }}>×</button></header>
      <ol>
        {steps.map((s) => (
          <li key={s.label} className={s.done ? 'done' : ''}>
            {s.done ? <span>{s.label} <span className="mut">· done</span></span> : <button onClick={s.go}>{s.label}</button>}
          </li>
        ))}
      </ol>
      <p className="mut">Then hold a business call in the client's room: Ada takes the notes and proposes the changes.</p>
    </section>
  )
}

const WALKED = 'commonplace.walked'

/** How to move, for somebody who never has; gone with their first steps. */
export function WalkHint() {
  const [show, setShow] = useState(() => localStorage.getItem(WALKED) === null)
  useEffect(() => {
    if (!show) return
    const t = setInterval(() => {
      if (avatar.speed === 0) return
      localStorage.setItem(WALKED, '1')
      setShow(false)
    }, 500)
    return () => clearInterval(t)
  }, [show])
  return show ? <div className="bubble walk-hint">Walk with <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or click the floor. Click a person to call or message them.</div> : null
}
