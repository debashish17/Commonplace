import { useEffect, useState } from 'react'
import { DEMO_PEOPLE, ROLE_LABEL, type DemoKey } from '@office/shared'
import { loadChanges, loadMeetings, useRecords } from '../access/data'
import { useMeetingPick } from '../access/MeetingsSection'
import { openAda } from '../ada/store'
import { ask, openAsk } from '../ask/store'
import { signOut, useAuth } from '../auth/store'
import { useApp } from '../app/store'
import { notify, send, useNet } from '../net/room'
import { friendLink, sitAs } from './door'
import { loadMine, markTried, useMinutesLeft, useMine, useMyKey } from './mine'

/** See the same office as another of its four people. The connection belongs to one person, so reload. */
export async function viewAs(person: DemoKey): Promise<void> {
  markTried('as')
  const went = await sitAs(person)
  if (went.ok || useNet.getState().status === 'offline') window.location.replace('/office') // somebody else comes in at the office
  else notify(went.error)
}

/**
 * Workspace Home, in a visitor's copy of the demo: what there is to try, with what is done ticked
 * off, and how long the office lasts. In the 3D view the scripted colleagues lead the way.
 */
export default function TryThis() {
  const mine = useMine((s) => s.mine)
  const key = useMyKey()
  const minutes = useMinutesLeft()
  const role = useAuth((s) => s.me?.role)
  useEffect(() => { void loadMine() }, [])
  if (!mine || minutes === null) return null
  return (
    <section className="first-steps try-this" aria-label="Things to try">
      <header><h2>{role === 'guest' ? 'You are a guest here' : 'Things to try'}</h2><span className="mut">This office closes in {minutes} {minutes === 1 ? 'minute' : 'minutes'}</span></header>
      {role === 'guest' ? <p>This is all Sam sees: the room they are invited to, its chat, and the people in it. No records, no meeting notes, no Ada.</p> : <Things />}
      <footer>
        {key !== 'admin' && <button className="mini" onClick={() => void viewAs('admin')}>Back to Maya</button>}
        <FriendLink code={mine.code} />
        <button className="mini ghost" onClick={() => void signOut('/demo')}>Start over</button>
        <a className="mini ghost" href="/contact?kind=feedback&from=demo" target="_blank" rel="noreferrer">Send feedback</a>
      </footer>
      <p className="mut">Theo and Priya are scripted. Notes, proposals and answers are written by the AI as you ask.</p>
    </section>
  )
}

/** Only the last two hours: the meeting that came with the office is older. */
const isNew = (at: string) => Date.now() - Date.parse(at) < 2 * 3600_000

function Things() {
  const meetings = useRecords(loadMeetings).data
  const changes = useRecords(loadChanges).data
  const tried = useMine((s) => s.tried)
  const setSection = useApp((s) => s.setSection)
  const setMode = useApp((s) => s.setMode)
  const met = meetings?.find((m) => isNew(m.startedAt))
  const from = changes?.filter((c) => c.meetingId === met?.id) ?? []
  const waiting = from.filter((c) => c.status === 'pending').length
  const things = [
    met
      ? { label: 'Join the meeting in the Acme room', done: true, go: () => { useMeetingPick.getState().pick(met.id); setSection('meetings') } }
      : { label: 'Join the meeting in the Acme room', done: false, go: () => { setMode('office'); send.joinRoom('acme_room') } },
    { label: waiting ? `Decide on the ${waiting} ${waiting === 1 ? 'change' : 'changes'} Ada proposes from it` : 'Decide on the changes Ada proposes from it', done: from.some((c) => c.status !== 'pending'), go: () => setSection('approvals') },
    { label: 'Ask the office why Go-live moved', done: tried.has('ask'), go: () => { openAsk(); void ask('Why did Go-live move?') } },
    { label: 'Let Ada draft the email to Acme', done: tried.has('ada'), go: () => openAda('Draft a short email to Alex at Acme about the new go-live date') },
    { label: 'See the office as Sam, a guest', done: tried.has('as'), go: () => void viewAs('guest') },
  ]
  // a step is ticked only once the ones before it are: asking why Go-live moved means little before the meeting
  const ticked = things.map((t, i) => t.done && things.slice(0, i).every((before) => before.done))
  return (
    <ol>
      {things.map((t, i) => ({ ...t, done: ticked[i] })).map((t, i) => (
        <li key={t.label}>
          <button className={t.done ? 'step done' : 'step'} aria-label={t.done ? `${t.label}, done` : undefined} onClick={t.go}>
            <span className="step-n" aria-hidden="true">{t.done ? '✓' : i + 1}</span>{t.label}
          </button>
        </li>
      ))}
    </ol>
  )
}

function FriendLink({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button className="mini ghost" onClick={() => void navigator.clipboard?.writeText(friendLink(code)).then(() => setCopied(true))}>
      {copied ? 'Link copied: send it to a friend' : 'Copy a link for a friend'}
    </button>
  )
}

/** The people "View as" offers, in the top bar. */
export const viewLabel = (p: (typeof DEMO_PEOPLE)[number]) => `${p.name.split(' ')[0]} · ${p.key === 'lead' ? 'Lead' : ROLE_LABEL[p.role]}`
