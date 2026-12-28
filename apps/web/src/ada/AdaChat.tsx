import { useEffect, useRef, useState } from 'react'
import type { AgentReply } from '@office/shared'
import { loadClients, ownClient, useRecords } from '../access/data'
import { useApp } from '../app/store'
import { canOpen, openSource } from '../ask/sources'
import { useAuth } from '../auth/store'
import { closeAda, tellAda, useAda } from './store'
import Pal from '../pals/Pal'

/**
 * Talking with Ada (M8). She answers from the records you may see, cites them, writes drafts
 * (you copy and send them; she never sends), and proposes record changes that wait for approval.
 */
function Starters({ onPick }: { onPick: (text: string) => void }) {
  const me = useAuth((s) => s.me)
  const client = ownClient(useRecords(loadClients).data ?? [], me?.id)
  const starters = ['Give me my morning brief', ...(client ? [`Draft a follow-up email to ${client.name}`, `What is blocked ${client.projects[0] ? `on ${client.projects[0].name}` : `for ${client.name}`}?`] : [])]
  return <div className="ada-starters">{starters.map((s) => <button key={s} className="chip" onClick={() => onPick(s)}>{s}</button>)}</div>
}

/** A draft to check and send yourself; My day keeps them (`onRemove`). */
export function Draft({ title, body, onRemove }: { title: string; body: string; onRemove?: () => void }) {
  const [copied, setCopied] = useState(false)
  return (
    <article className="ada-draft" aria-label={`Draft: ${title}`}>
      <header>
        <b>{title}</b>
        <span>
          <button onClick={() => void navigator.clipboard?.writeText(body).then(() => setCopied(true), () => setCopied(false))}>{copied ? 'Copied' : 'Copy'}</button>
          {onRemove && <button onClick={onRemove}>Remove</button>}
        </span>
      </header>
      <pre>{body}</pre>
    </article>
  )
}

/** What Ada said; `onPick` answers a question of hers, on her latest turn only. */
function AdaTurn({ reply, onPick }: { reply: AgentReply; onPick?: (option: string) => void }) {
  const setSection = useApp((s) => s.setSection)
  return (
    <div className="ada-turn">
      <p>{reply.reply}</p>
      {onPick && reply.options.length > 0 && (
        <div className="ada-options" role="group" aria-label="Answers">
          {reply.options.map((o) => <button key={o} className="chip" onClick={() => onPick(o)}>{o}</button>)}
        </div>
      )}
      {reply.drafts.map((d, i) => <Draft key={i} {...d} />)}
      {reply.proposed.length > 0 && (
        <section className="ada-proposed" aria-label="Proposed changes">
          {reply.proposed.map((p, i) => <div key={i}><span className={`kind ${p.kind}`}>{p.kind === 'important' ? 'Important' : 'Everyday'}</span> {p.summary} <span className="mut">· waits for approval</span></div>)}
          <button className="chip" onClick={() => { setSection('approvals'); closeAda() }}>Open Approvals</button>
        </section>
      )}
      {reply.sources.length > 0 && (
        <section className="ada-sources" aria-label="Sources">
          {reply.sources.map((s) => (
            <button key={s.n} className="chip" title={s.text} onClick={() => { void openSource(s); closeAda() }} disabled={!canOpen(s)}>[{s.n}] {s.title}</button>
          ))}
        </section>
      )}
      {reply.uncited && <p className="mut small">Ada names no record for this. Check it before you rely on it.</p>}
      {reply.limited && <p className="mut small">Today's AI limit is reached, so Ada answers with her simpler offline rules until tomorrow.</p>}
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
        {!turns.length && <Starters onPick={send} />}
        {turns.map((t, i) => t.role === 'user'
          ? <div key={i} className="you"><span>{t.text}</span></div>
          : <AdaTurn key={i} reply={t.reply} onPick={i === turns.length - 1 && !busy ? send : undefined} />)}
        {busy && <div className="mut small pal-line"><Pal size={20} play="sizeSwap" />Ada is working…</div>}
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
