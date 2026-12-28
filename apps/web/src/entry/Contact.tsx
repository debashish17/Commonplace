import { useState, type FormEvent } from 'react'
import { NOTE_KINDS, NOTE_LABEL, NOTE_MAX, type NoteKind } from '@office/shared'
import { sentence, serverUrl } from '../net/server'
import { link } from './route'
import Site from './Site'
import Dance from '../pals/Dance'

const REPO = 'https://github.com/debashish17/Commonplace'
const MAIL = 'hello@dibyadebashish.com'

/** What each choice asks for, and what happens next. */
const ASK: Record<NoteKind, { lede: string; message: string; sent: string }> = {
  access: {
    lede: 'Commonplace is in early access. Say who you are and how big the team is, and the developer will write back about an office of your own.',
    message: 'Anything you would like it to do (optional)',
    sent: 'Thank you. Your request reached the developer, who will write back to the address you gave.',
  },
  feedback: {
    lede: 'What worked, what was confusing, what you missed. Anonymous is fine; leave an address if you would like an answer.',
    message: 'Your feedback',
    sent: 'Thank you: your feedback reached the developer. It is read, every word.',
  },
  contact: {
    lede: 'A question, an idea, a job, a bug: write to the person who built it.',
    message: 'Your message',
    sent: 'Thank you. Your message reached the developer, who will write back to the address you gave.',
  },
}

const kindFrom = (search: string, hash: string): NoteKind => {
  const asked = new URLSearchParams(search).get('kind') ?? hash.replace(/^#/, '')
  return NOTE_KINDS.find((k) => k === asked) ?? 'feedback'
}

/**
 * "/contact" (2026-12-28): request access, give feedback on the demo, or write to the developer.
 * Kept in the database for the developer (POST /notes); nothing is emailed from here.
 */
export default function Contact() {
  const [kind, setKind] = useState<NoteKind>(() => kindFrom(window.location.search, window.location.hash))
  const [state, setState] = useState<'writing' | 'sending' | 'sent'>('writing')
  const [error, setError] = useState<string | null>(null)
  const from = new URLSearchParams(window.location.search).get('from') ?? ''
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const field = (name: string) => String(form.get(name) ?? '')
    setState('sending')
    setError(null)
    try {
      const res = await fetch(`${serverUrl()}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, name: field('name'), email: field('email'), team: field('team'), message: field('message'), page: from.slice(0, 200), website: field('website') }),
      })
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'that did not go through right now: try again')
      setState('sent')
    } catch (err) {
      setError(sentence(err instanceof TypeError ? 'the server could not be reached: try again in a moment' : (err as Error).message))
      setState('writing')
    }
  }
  return (
    <Site title="Get in touch · Commonplace" className="doc contact-page">
      <header className="doc-head">
        <h1>Get in touch</h1>
        <p>Commonplace is built by one developer, and it is there to be tried. Ask for an office for your team, say what you made of the demo, or just write.</p>
      </header>
      <section className="contact" aria-label="Send a note to the developer">
        {state === 'sent' ? (
          <div className="contact-sent" role="status">
            <p className="pal-line"><Dance size={40} />{ASK[kind].sent}</p>
            <p className="contact-next"><a className="btn-dark" {...link('/demo')}>Back to the demo</a> <button className="btn-text" onClick={() => setState('writing')}>Send another</button></p>
          </div>
        ) : (
          <form onSubmit={(e) => void send(e)}>
            <fieldset className="contact-kinds">
              <legend>What is it about?</legend>
              {NOTE_KINDS.map((k) => (
                <label key={k} className={kind === k ? 'on' : ''}>
                  <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} />{NOTE_LABEL[k]}
                </label>
              ))}
            </fieldset>
            <p className="contact-lede">{ASK[kind].lede}</p>
            <div className="contact-two">
              <label><span>Your name {kind === 'feedback' && <span className="quiet">(optional)</span>}</span><input name="name" autoComplete="name" maxLength={80} /></label>
              <label><span>Email {kind === 'feedback' && <span className="quiet">(optional)</span>}</span><input name="email" type="email" autoComplete="email" maxLength={200} required={kind !== 'feedback'} /></label>
            </div>
            {kind === 'access' && <label>Your team, and how many you are<input name="team" maxLength={120} placeholder="Studio North, 6 people" /></label>}
            <label>{ASK[kind].message}<textarea name="message" rows={6} maxLength={NOTE_MAX} required={kind !== 'access'} /></label>
            {/* left empty by people: only form-filling robots fill it in */}
            <label className="contact-trap" aria-hidden="true">Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
            {error && <p className="contact-error" role="alert">{error}</p>}
            <p className="contact-go">
              <button className="btn-dark" disabled={state === 'sending'}>{state === 'sending' ? 'Sending…' : kind === 'access' ? 'Request access' : 'Send'}</button>
              <span className="small">It goes to the developer only. Nothing is shared or put on a list.</span>
            </p>
          </form>
        )}
        <aside className="contact-code">
          <h2>Or write an email</h2>
          <p><a href={`mailto:${MAIL}`}>{MAIL}</a></p>
          <h2>The code is open</h2>
          <p>Commonplace is on GitHub. A bug or an idea can be an issue there too.</p>
          <p><a href={REPO} target="_blank" rel="noreferrer">See it on GitHub</a> · <a href={`${REPO}/issues`} target="_blank" rel="noreferrer">Open an issue</a></p>
        </aside>
      </section>
    </Site>
  )
}
