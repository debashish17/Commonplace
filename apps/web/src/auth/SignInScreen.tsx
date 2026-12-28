import Pal from '../pals/Pal'
import { useEffect, useState } from 'react'
import type { MyRequest } from '@office/shared'
import { DEMO_PEOPLE, DISPLAY_NAME_MAX, ROLE_LABEL } from '@office/shared'
import { DemoOver } from '../demo/DemoScreen'
import Door from '../entry/Door'
import { link } from '../entry/route'
import { myRequest, requestOffice } from './request'
import { claimAgain, demoOver, guessName, saveName, sendLink, signInDemo, signInWithGoogle, signOut, useAuth } from './store'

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

const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })

/**
 * Signed in, with no office (2026-12-28): not a dead end. Look around in the demo, ask the
 * developer for an office of your own (and see, coming back, what became of it), or ask your team.
 */
function NoOffice() {
  const { session, demo } = useAuth()
  const email = session?.user.email ?? ''
  const [asked, setAsked] = useState<MyRequest | undefined>(undefined)
  const [team, setTeam] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { myRequest().then(setAsked, () => setAsked(null)) }, [])
  const send = async () => {
    setBusy(true)
    const wrong = await requestOffice(team, message, email)
    setBusy(false)
    if (wrong) setError(wrong)
    else setAsked({ sentAt: new Date().toISOString(), status: 'new', team })
  }
  return (
    <>
      <h1>You are in, but there is no office for you yet</h1>
      <p>Signed in as <strong>{email}</strong>. Offices are made one by one while Commonplace is in early access.</p>
      {asked === undefined ? <p className="mut" role="status">Looking for your request…</p>
        : asked ? (
          <div className="no-office-asked" role="status">
            <p><strong>You asked for an office on {when(asked.sentAt)}{asked.team ? `, for ${asked.team}` : ''}.</strong></p>
            <p>{asked.status === 'done' ? 'The developer has answered it. If your office is not here yet, write on the contact page.' : 'Once it is made, signing in here with this address takes you straight into it, as its owner.'}</p>
          </div>
        ) : (
          <form className="no-office-ask" onSubmit={(e) => { e.preventDefault(); void send() }}>
            <h2>Ask for an office of your own</h2>
            <label>Your team, and how many you are<input value={team} onChange={(e) => setTeam(e.target.value)} maxLength={120} placeholder="Studio North, 6 people" /></label>
            <label><span>What you would use it for <span className="mut">(optional)</span></span><textarea value={message} onChange={(e) => setMessage(e.target.value)} maxLength={2000} rows={3} /></label>
            <button type="submit" className="btn-dark" disabled={busy}>{busy ? 'Sending…' : 'Ask for an office'}</button>
            {error && <p className="error" role="alert">{error}</p>}
          </form>
        )}
      <div className="no-office-more">
        {demo && <p><strong>Look around meanwhile:</strong> <a {...link('/demo')}>try the demo</a>, a whole office with a team in it, yours for an hour.</p>}
        <p><strong>Expecting an invite from your team?</strong> Ask your admin to add exactly <strong>{email}</strong>, then sign in again.</p>
        <p><button className="btn-text" onClick={() => void signOut('/login')}>Sign in with another account</button></p>
      </div>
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
  const { demo, people, google } = useAuth()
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
      <h1>Sign in</h1>
      {google && (
        <>
          <button className="btn-google" onClick={() => void signInWithGoogle()}>
            <svg aria-hidden="true" viewBox="0 0 48 48" width="20" height="20"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
            Continue with Google
          </button>
          <p className="or"><span>or</span></p>
        </>
      )}
      <form onSubmit={(e) => { e.preventDefault(); const to = email.trim(); void sendLink(to).then((ok) => setSent(ok ? to : null)) }}>
        <label>
          Your email
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" autoComplete="email" />
        </label>
        <button type="submit" className="btn-dark" disabled={!email.trim()}>Email me a sign-in link</button>
      </form>
      <p className="small">There is no password. An office is by invitation: an admin adds your address first. No office yet? Sign in, and ask for one.</p>
      {demo && <p>Only looking? <a {...link('/demo')}>Try the demo</a>, without signing in.</p>}
      <p className="small">By signing in you agree to the <a {...link('/terms')}>terms</a> and the <a {...link('/privacy')}>privacy</a> page.</p>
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
      {/* the pals peek out to say hello (owner, 2026-12-28) */}
      <Pal size={64} play="hello" className="door-pal" />
      {phase === 'naming' ? <YourName />
        : phase === 'refused' ? <Refused />
        : phase === 'noOffice' ? <NoOffice />
        : phase === 'signedOut' ? <><ByEmail />{error && <p className="error" role="alert">{error}</p>}</>
        : <p className="mut" role="status">{phase === 'waiting' ? 'The office does not answer yet. Trying again…' : 'Signing you in…'}</p>}
    </Door>
  )
}
