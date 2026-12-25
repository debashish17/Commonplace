import { useEffect, useState, type ReactNode } from 'react'
import { DEMO_PEOPLE, type DemoFriends, type DemoKey } from '@office/shared'
import { signOut, useAuth } from '../auth/store'
import Door from '../entry/Door'
import { prepareOffice } from '../entry/office'
import { go, link } from '../entry/route'
import { useNet } from '../net/state'
import { codeIn, joinFriend, loadFriends, startDemo, useInCopy, type Went } from './door'

/** Into the office. Its connection belongs to one person, so a page that had one starts anew. */
function enterOffice(): void {
  if (useNet.getState().status === 'idle') go('/office')
  else window.location.assign('/office')
}

/** Going in: what is on its way, and what went wrong. */
function useWayIn() {
  const [going, setGoing] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const come = async (as: string, way: () => Promise<Went>) => {
    setGoing(as)
    setProblem(null)
    const went = await way()
    if (went.ok) return enterOffice()
    setProblem(went.error)
    setGoing(null)
  }
  return { going, problem, come }
}
type WayIn = ReturnType<typeof useWayIn>

function Problem({ children }: { children: ReactNode }) {
  return children ? <p className="error" role="alert">{children}</p> : null
}

/** On a small screen: this is the wrong place for it, and how to take the page to the right one. */
function OnAPhone() {
  const [copied, setCopied] = useState(false)
  return (
    <div className="on-phone">
      <p>The office is made for a laptop, with keys to walk and room for the chat. Take this page there, or look around here first.</p>
      <button className="btn-plain" onClick={() => void navigator.clipboard?.writeText(window.location.href).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy the link'}</button>
    </div>
  )
}

/** What the demo is, and the button that starts it. */
function Start({ way: { going, problem, come }, again = false }: { way: WayIn; again?: boolean }) {
  const own = useAuth((s) => (s.phase === 'signedIn' ? s.me : null))
  return (
    <>
      <h1>Theo and Priya are waiting for you</h1>
      <p>You are Maya Patel, who runs this office. A few seconds after you walk in, Theo calls you into the Acme room. The meeting takes about a minute, and its last question is for you.</p>
      <p>You need no microphone: read along, and type your answer.</p>
      {own && !again && <p className="entry-note">You are signed in as {own.name}. The demo signs you out here; your own office stays as it is.</p>}
      <div className="entry-go">
        <button className="btn-dark" disabled={going !== null} onClick={() => void come('new', startDemo)}>{going ? 'Opening your office…' : again ? 'Start over in a new one' : 'Walk in'}</button>
        {own && !again && <a className="btn-plain" {...link('/office')}>Back to my office</a>}
      </div>
      <Problem>{problem}</Problem>
      <OnAPhone />
      <p className="small">Theo and Priya are scripted. The notes, the proposed changes and every answer are written by the AI while you watch. The office is yours alone, and is deleted after an hour.</p>
    </>
  )
}

/** You have a copy already: back in, or a new one. */
function Running({ way }: { way: WayIn }) {
  const me = useAuth((s) => s.me)
  return (
    <>
      <h1>Your demo office is still open</h1>
      <p>You are in it as {me?.name}. A new one starts from the beginning, with the meeting.</p>
      <div className="entry-go">
        <button className="btn-dark" disabled={way.going !== null} onClick={enterOffice}>Go back in</button>
        <button className="btn-plain" disabled={way.going !== null} onClick={() => void way.come('new', startDemo)}>{way.going ? 'Opening your office…' : 'Start over'}</button>
      </div>
      <Problem>{way.problem}</Problem>
    </>
  )
}

/** A friend's link: who of the four is free. */
function Friend({ code, way }: { code: string; way: WayIn }) {
  const [friends, setFriends] = useState<DemoFriends | null>(null)
  const [closed, setClosed] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    const look = () => loadFriends(code).then((f) => { if (live) { setFriends(f); setClosed(null) } }, (e: Error) => { if (live) setClosed(e.message) })
    void look()
    const t = setInterval(look, 5000)
    return () => { live = false; clearInterval(t) }
  }, [code])
  if (closed) {
    return (
      <>
        <h1>This demo office is not open any more</h1>
        <p>{closed} Demo offices last an hour. You can have one of your own.</p>
        <div className="entry-go"><button className="btn-dark" disabled={way.going !== null} onClick={() => void way.come('new', startDemo)}>{way.going ? 'Opening your office…' : 'Start my own'}</button></div>
        <Problem>{way.problem}</Problem>
      </>
    )
  }
  const minutes = friends ? Math.max(0, Math.round((Date.parse(friends.endsAt) - Date.now()) / 60_000)) : 0
  const blurb = (key: DemoKey) => DEMO_PEOPLE.find((p) => p.key === key)!.blurb
  return (
    <>
      <h1>You are invited to a demo office</h1>
      <p>Pick who you want to be. You can talk to each other there, with your microphones.{friends ? ` It closes in ${minutes} minutes.` : ''}</p>
      <div className="demo-people" role="group" aria-label="Who do you want to be?">
        {friends?.people.map((p) => (
          <button key={p.key} className="demo-person" disabled={p.here || way.going !== null} onClick={() => void way.come(p.key, () => joinFriend(code, p.key))}>
            <span className="demo-name">{p.name}</span>
            <span className="mut">{p.here ? 'Somebody is here as them' : way.going === p.key ? 'Walking in…' : blurb(p.key)}</span>
          </button>
        ))}
        {!friends && <p className="mut" role="status">Looking who is there…</p>}
      </div>
      <Problem>{way.problem}</Problem>
      <OnAPhone />
    </>
  )
}

/** "/demo": a visitor's way into a copy of the demo office, or into a friend's. */
export default function DemoScreen() {
  const phase = useAuth((s) => s.phase)
  const demo = useAuth((s) => s.demo)
  const inCopy = useInCopy()
  const [code] = useState(() => codeIn(window.location.hash))
  const way = useWayIn()
  useEffect(prepareOffice, [])
  const running = phase === 'signedIn' && inCopy
  return (
    <Door place="acme" title="Try the demo">
      {phase === 'loading' || phase === 'waiting' ? <p className="mut" role="status">{phase === 'waiting' ? 'The office does not answer yet. Trying again…' : ''}</p>
        : !demo ? (
          <>
            <h1>The demo is closed</h1>
            <p>This server does not open demo offices. If you have an office here, sign in.</p>
            <div className="entry-go"><a className="btn-dark" {...link('/login')}>Sign in</a></div>
          </>
        )
        : code ? <Friend code={code} way={way} />
        : running ? <Running way={way} />
        : <Start way={way} />}
    </Door>
  )
}

/** Shown when a copy has ended, or the person you play was removed from it. */
export function DemoOver() {
  return (
    <>
      <h1 id="ended-title">This demo office has closed</h1>
      <p>Demo offices last an hour, and are then deleted with everything in them. You can start a new one.</p>
      <div className="entry-go">
        <button className="btn-dark" autoFocus onClick={() => void signOut('/demo')}>Start a new one</button>
        <button className="btn-plain" onClick={() => void signOut('/')}>To the front page</button>
      </div>
    </>
  )
}
