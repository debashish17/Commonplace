import { useEffect, useRef, useState } from 'react'
import type { AgentReply } from '@office/shared'
import { useClientPick } from '../access/data'
import { useApp } from '../app/store'
import { closeAda, tellAda, useAda } from './store'

/**
 * Talking with Ada (M8). She answers from the records you may see, cites them, writes drafts
 * (you copy and send them; she never sends), and proposes record changes that wait for approval.
 */
const STARTERS = ['Give me my morning brief', 'Draft a follow-up email to Acme', 'What is blocked on the website relaunch?']

function Draft({ title, body }: { title: string; body: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <article className="ada-draft" aria-label={`Draft: ${title}`}>
      <header><b>{title}</b><button onClick={() => void navigator.clipboard?.writeText(body).then(() => setCopied(true), () => setCopied(false))}>{copied ? 'Copied' : 'Copy'}</button></header>
      <pre>{body}</pre>
    </article>
  )
}

function AdaTurn({ reply }: { reply: AgentReply }) {
  const setMode = useApp((s) => s.setMode)
  const setSection = useApp((s) => s.setSection)
  const pick = useClientPick((s) => s.pick)
  const go = (section: 'approvals' | 'clients', clientId?: string | null) => {
    if (clientId) pick(clientId)
    setMode('workspace')
    setSection(section)
    closeAda()
  }
  return (
    <div className="ada-turn">
      <p>{reply.reply}</p>
      {reply.drafts.map((d, i) => <Draft key={i} {...d} />)}
      {reply.proposed.length > 0 && (
        <section className="ada-proposed" aria-label="Proposed changes">
          {reply.proposed.map((p, i) => <div key={i}><span className={`kind ${p.kind}`}>{p.kind === 'important' ? 'Important' : 'Everyday'}</span> {p.summary} <span className="mut">· waits for approval</span></div>)}
          <button className="chip" onClick={() => go('approvals')}>Open Approvals</button>
        </section>
      )}
      {reply.sources.length > 0 && (
        <section className="ada-sources" aria-label="Sources">
          {reply.sources.map((s) => (
            <button key={s.n} className="chip" title={s.text} onClick={() => s.clientId && go('clients', s.clientId)} disabled={!s.clientId}>[{s.n}] {s.title}</button>
          ))}
        </section>
      )}
    </div>
  )
}

export default function AdaChat() {
  const open = useAda((s) => s.open)
  const turns = useAda((s) => s.turns)
  const busy = useAda((s) => s.busy)
  const error = useAda((s) => s.error)
  const [text, setText] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { if (open) input.current?.focus() }, [open])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [turns.length, busy])
  if (!open) return null
  const send = (t: string) => { setText(''); void tellAda(t) }
  return (
    <aside className="ada-chat" role="dialog" aria-label="Ada">
      <header>
        <span className="ada">Ada</span>
        <div><b>Ada</b> <span className="pill-ai">AI</span><div className="mut small">Your AI coworker. Uses only records you may see; record changes wait for approval.</div></div>
        <button className="ghost" aria-label="Close Ada" onClick={closeAda}>×</button>
      </header>
      <div className="ada-log" aria-live="polite">
        {!turns.length && (
          <div className="ada-starters">
            {STARTERS.map((s) => <button key={s} className="chip" onClick={() => send(s)}>{s}</button>)}
          </div>
        )}
        {turns.map((t, i) => t.role === 'user'
          ? <div key={i} className="you"><span>{t.text}</span></div>
          : <AdaTurn key={i} reply={t.reply} />)}
        {busy && <div className="mut small">Ada is working…</div>}
        {error && <p className="error" role="alert">{error}</p>}
        <div ref={end} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); send(text) }}>
        <textarea ref={input} aria-label="Message Ada" rows={2} maxLength={2000} value={text} placeholder="Ask Ada, or ask her to draft or change something"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(text) } }} />
        <button type="submit" disabled={busy || !text.trim()}>Send</button>
      </form>
    </aside>
  )
}
