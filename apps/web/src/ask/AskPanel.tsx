import { useEffect, useRef, useState } from 'react'
import type { AskSource } from '@office/shared'
import { useClientPick } from '../access/data'
import { useApp } from '../app/store'
import { ask, closeAsk, NO_RECORD, openAsk, QUESTION_MAX, useAsk } from './store'

/**
 * Ask the office (M6): one question, one answer from the records you may see. Each claim shows
 * the numbers of its sources; each source opens its client. With nothing relevant the office
 * says it has no record. Opens from the top bar, the office's Ada bar, or Ctrl K.
 */
const KIND: Record<AskSource['kind'], string> = {
  client: 'Client', project: 'Project', milestone: 'Milestone', task: 'Task', promise: 'Promise', timeline: 'Timeline', topic: 'Meeting', brain: 'Brain',
}
const EXAMPLES = ['What did we promise Acme?', 'What is blocked on the website relaunch?', 'Who is Acme\'s contact?']

export default function AskPanel() {
  const open = useAsk((s) => s.open)
  const busy = useAsk((s) => s.busy)
  const answer = useAsk((s) => s.answer)
  const error = useAsk((s) => s.error)
  const [question, setQuestion] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const setMode = useApp((s) => s.setMode)
  const setSection = useApp((s) => s.setSection)
  const pick = useClientPick((s) => s.pick)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        openAsk()
      } else if (e.key === 'Escape' && useAsk.getState().open) {
        closeAsk()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    if (open) input.current?.focus()
  }, [open])
  if (!open) return null

  const openSource = (s: AskSource) => {
    if (!s.clientId) return
    pick(s.clientId)
    setMode('workspace')
    setSection('clients')
    closeAsk()
  }
  const submit = (q: string) => {
    setQuestion(q)
    void ask(q)
  }
  return (
    <div className="ask-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) closeAsk() }}>
      <section className="ask" role="dialog" aria-modal="true" aria-label="Ask the office">
        <form onSubmit={(e) => { e.preventDefault(); submit(question) }}>
          <span className="ada">Ada</span>
          <input ref={input} value={question} maxLength={QUESTION_MAX} placeholder="Ask the office about clients, projects, promises…"
            aria-label="Question" onChange={(e) => setQuestion(e.target.value)} />
          <button type="submit" disabled={busy || question.trim().length < 2}>{busy ? 'Thinking…' : 'Ask'}</button>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
        {!answer && !error && (
          <div className="ask-examples">
            <span className="mut">Answers come only from records you may see, with their sources. Try:</span>
            {EXAMPLES.map((q) => <button key={q} className="chip" onClick={() => submit(q)}>{q}</button>)}
          </div>
        )}
        {answer && (
          <div className="ask-answer" aria-label="Answer" aria-busy={busy}>
            {answer.none ? (
              <p className="none">{NO_RECORD} <span className="mut">Nothing you may see answers “{answer.question}”.</span></p>
            ) : (
              <>
                <ul className="claims">
                  {answer.claims.map((c, i) => (
                    <li key={i}>{c.text} {c.sources.map((n) => <sup key={n} className="cite">[{n}]</sup>)}</li>
                  ))}
                </ul>
                <h3>Sources</h3>
                <ol className="sources" aria-label="Sources">
                  {answer.sources.map((s) => (
                    <li key={s.n}>
                      <button className="source" onClick={() => openSource(s)} disabled={!s.clientId} title={s.text}>
                        <span className="n">{s.n}</span><span className="tag">{KIND[s.kind]}</span><span className="src-text"><b>{s.title}</b><span className="mut">{s.text}</span></span>
                      </button>
                    </li>
                  ))}
                </ol>
              </>
            )}
            {!answer.none && <p className="mut small">{answer.by === 'model' ? 'Answered by the AI from the sources above.' : 'Answered offline: the sources are quoted as they are.'}</p>}
          </div>
        )}
      </section>
    </div>
  )
}
