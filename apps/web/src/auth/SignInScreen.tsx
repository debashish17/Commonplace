import { useState } from 'react'
import { DEMO_PEOPLE, DISPLAY_NAME_MAX, ROLE_LABEL } from '@office/shared'
import { DemoOver } from '../demo/DemoScreen'
import Door from '../entry/Door'
import { link } from '../entry/route'
import { claimAgain, demoOver, guessName, saveName, sendLink, signInDemo, signOut, useAuth } from './store'

/** The first time you sign in: your name, before anyone sees you. */
function YourName() {
  const me = useAuth((s) => s.me)
  const [name, setName] = useState(guessName(me?.email ?? null))
  const [error, setError] = useState<string | null>(null)
  return (
    <form onSubmit={(e) => { e.preventDefault(); void saveName(name).then(setError) }}>
      <h1>Welcome{me?.isOwner ? ' to your office' : ''}</h1>
      <label>
        What should people call you?
        <input autoFocus maxLength={DISPLAY_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
      </label>
      <p className="small">It shows above your character and next to what you say. You can change it later.</p>
      <button type="submit" className="btn-dark" disabled={!name.trim()}>Enter the office</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  )
}

function Refused() {
  const { error, again, demo } = useAuth()
  if (error === demoOver) return <DemoOver />
  return (
    <>
      <h1>{again ? 'Could not sign you in' : 'Not in this office yet'}</h1>
      <p role="alert">{error}</p>
      <div className="entry-go">
        {again && <button className="btn-dark" onClick={claimAgain}>Try again</button>}
        <button className={again ? 'btn-plain' : 'btn-dark'} onClick={() => void signOut('/login')}>Use another email</button>
      </div>
      {demo && !again && <p>You can still look around: <a {...link('/demo')}>try the demo</a>.</p>}
    </>
  )
}

/** The four seeded people, each a click away: a development server only. */
function SeededPeople() {
  const [busy, setBusy] = useState<string | null>(null)
  return (
    <section aria-label="Try the demo">
      <h2>On this development server, come in as</h2>
      <div className="demo-people">
        {DEMO_PEOPLE.map((p) => (
          <button key={p.key} className="demo-person" disabled={busy !== null} onClick={() => { setBusy(p.key); void signInDemo(p.key).then(() => setBusy(null)) }}>
            <span className="demo-name">{p.name}<span className={`role-badge ${p.role}`}>{p.key === 'lead' ? 'Lead' : ROLE_LABEL[p.role]}</span></span>
            <span className="mut">{busy === p.key ? 'Signing in…' : p.blurb}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

function ByEmail() {
  const { demo, people } = useAuth()
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState<string | null>(null)
  if (sent) {
    return (
      <>
        <h1>Check your inbox</h1>
        <p role="status">We sent a sign-in link to {sent}. Open it on this computer; it works once.</p>
        {import.meta.env.DEV && <p className="small">Here in development, the mail is at <a href="http://127.0.0.1:54324" target="_blank" rel="noreferrer">127.0.0.1:54324</a>.</p>}
        <div className="entry-go"><button className="btn-plain" onClick={() => setSent(null)}>Use another email</button></div>
      </>
    )
  }
  return (
    <>
      <form onSubmit={(e) => { e.preventDefault(); const to = email.trim(); void sendLink(to).then((ok) => setSent(ok ? to : null)) }}>
        <h1>Sign in</h1>
        <label>
          Your email
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" autoComplete="email" />
        </label>
        <button type="submit" className="btn-dark" disabled={!email.trim()}>Email me a sign-in link</button>
      </form>
      <p className="small">There is no password. An office is by invitation: an admin adds your address first. No office yet? <a {...link('/contact?kind=access')}>Request access</a>.</p>
      {demo && <p>Only looking? <a {...link('/demo')}>Try the demo</a>, without signing in.</p>}
      {people && <SeededPeople />}
    </>
  )
}

/** "/login", and "/office" for whoever is not in yet: a link by email, your name the first time, or why you may not come in. */
export default function SignInScreen() {
  const phase = useAuth((s) => s.phase)
  const error = useAuth((s) => s.error)
  return (
    <Door place="entrance" title="Sign in">
      {phase === 'naming' ? <YourName />
        : phase === 'refused' ? <Refused />
        : phase === 'signedOut' ? <><ByEmail />{error && <p className="error" role="alert">{error}</p>}</>
        : <p className="mut" role="status">{phase === 'waiting' ? 'The office does not answer yet. Trying again…' : 'Signing you in…'}</p>}
    </Door>
  )
}
