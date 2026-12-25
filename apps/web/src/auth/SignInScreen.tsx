import { useState } from 'react'
import { DEMO_PEOPLE, DISPLAY_NAME_MAX, ROLE_LABEL } from '@office/shared'
import { claimAgain, guessName, saveName, sendLink, signInDemo, signOut, useAuth } from './store'

/** The first time you sign in: your name, before anyone sees you. */
function YourName() {
  const me = useAuth((s) => s.me)
  const [name, setName] = useState(guessName(me?.email ?? null))
  const [error, setError] = useState<string | null>(null)
  return (
    <main className="join">
      <form className="join-card" onSubmit={(e) => { e.preventDefault(); void saveName(name).then(setError) }}>
        <h1>Welcome{me?.isOwner ? ' to your office' : ''}</h1>
        <label>
          What should people call you?
          <input autoFocus maxLength={DISPLAY_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
        </label>
        <p className="mut">It shows above your character and next to what you say. You can change it later.</p>
        <button type="submit" className="btn-dark" disabled={!name.trim()}>Enter the office</button>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </main>
  )
}

/** Sign in (M3): try the demo as one of four ready-made people, or get a link by email. */
export default function SignInScreen() {
  const phase = useAuth((s) => s.phase)
  const demo = useAuth((s) => s.demo)
  const error = useAuth((s) => s.error)
  const again = useAuth((s) => s.again)
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  if (phase === 'naming') return <YourName />
  if (phase === 'checking' || phase === 'loading' || phase === 'waiting') {
    return <main className="join"><div className="join-card"><h1>Commonplace</h1><p className="mut" role="status">{phase === 'waiting' ? 'The office does not answer yet. Trying again…' : 'Signing you in…'}</p></div></main>
  }
  if (phase === 'refused') {
    return (
      <main className="join">
        <div className="join-card">
          <h1>{again ? 'Could not sign you in' : 'Not in this office yet'}</h1>
          <p className="mut" role="alert">{error}</p>
          {again && <button className="btn-dark" onClick={claimAgain}>Try again</button>}
          <button className={again ? 'mini' : 'btn-dark'} onClick={() => void signOut()}>Use another email</button>
        </div>
      </main>
    )
  }
  const tryDemo = async (key: (typeof DEMO_PEOPLE)[number]['key']) => {
    setBusy(key)
    await signInDemo(key)
    setBusy(null)
  }
  return (
    <main className="join">
      <div className="join-card wide">
        <h1>Commonplace</h1>
        <p className="mut">Your team's office: rooms, calls and the records behind them.</p>
        {demo && (
          <section aria-label="Try the demo">
            <h2 className="join-sub">Try the demo as…</h2>
            <div className="demo-people">
              {DEMO_PEOPLE.map((p) => (
                <button key={p.key} className="demo-person" disabled={busy !== null} onClick={() => void tryDemo(p.key)}>
                  <span className="demo-name">{p.name}<span className={`role-badge ${p.role}`}>{p.key === 'lead' ? 'Lead' : ROLE_LABEL[p.role]}</span></span>
                  <span className="mut">{busy === p.key ? 'Signing in…' : p.blurb}</span>
                </button>
              ))}
            </div>
          </section>
        )}
        <form
          className="join-email"
          onSubmit={(e) => {
            e.preventDefault()
            void sendLink(email.trim()).then(setSent)
          }}
        >
          <label>
            {demo ? 'Or sign in with your email' : 'Sign in with your email'}
            <input type="email" required value={email} onChange={(e) => { setEmail(e.target.value); setSent(false) }} placeholder="you@company.com" />
          </label>
          <button type="submit" className="btn-dark" disabled={!email.trim()}>Email me a sign-in link</button>
          {sent && (
            <p className="mut" role="status">
              Check your inbox for the link.
              {import.meta.env.DEV && <> Locally it is at <a href="http://127.0.0.1:54324" target="_blank" rel="noreferrer">127.0.0.1:54324</a>.</>}
            </p>
          )}
        </form>
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    </main>
  )
}
