import { useEffect, useRef, useState } from 'react'
import { longDay, type AskAbout, type AskResponse, type AskSource } from '@office/shared'
import { loadClients, ownClient, useRecords } from '../access/data'
import { useAuth } from '../auth/store'
import { canOpen, openSource, SOURCE_KIND } from './sources'
import { ask, closeAsk, NO_RECORD, openAsk, QUESTION_MAX, useAsk } from './store'
import Pal from '../pals/Pal'

/** Questions about a client of yours; none before there is one. */
function useExamples(): string[] {
  const me = useAuth((s) => s.me)
  const clients = useRecords(loadClients).data
  const client = ownClient(clients ?? [], me?.id)
  if (!client) return []
  return [
    `What did we promise ${client.name}?`,
    `What is blocked ${client.projects[0] ? `on ${client.projects[0].name}` : `for ${client.name}`}?`,
    `What changed for ${client.name} last week?`,
  ]
}

/** "tasks blocked, for Acme Co (3)", as the server says what it listed, in words: "Searched tasks blocked, for Acme Co: 3 found". */
export function searched(looked: string): string {
  const [, what, count] = /^(.*) \(([^()]*)\)$/.exec(looked) ?? [null, looked, null]
  if (count === null) return `Searched ${what}`
  return `Searched ${what}: ${count === '0' ? 'none found' : `${count} found`}`
}

/** Why there is no answer. An empty list was looked up in full, which is an answer in itself. */
function whyNone({ looked, question }: AskResponse): string {
  const empty = looked?.match(/^(.*) \(0\)$/)?.[1]
  if (empty) return `There are none among the records you can see: ${empty}.`
  return looked ? `Looked for ${looked}.` : `Nothing you may see answers “${question}”.`
}

function Answer({ answer, busy, onPick }: { answer: AskResponse; busy: boolean; onPick: (about: AskAbout) => void }) {
  const open = (s: AskSource) => { void openSource(s); closeAsk() }
  return (
    <div className="ask-answer" aria-label="Answer" aria-busy={busy}>
      {answer.none ? (
        <p className="none">{NO_RECORD} <span className="mut">{whyNone(answer)}</span></p>
      ) : answer.options.length > 0 ? (
        <div role="group" aria-label="Which one do you mean?">
          <p className="none">Which one do you mean?</p>
          <div className="ask-options">{answer.options.map((o) => <button key={o.about.refId} className="chip" disabled={busy} onClick={() => onPick(o.about)}>{o.label}</button>)}</div>
        </div>
      ) : (
        <>
          {answer.asOf && <p className="mut">As the records stood on {longDay(answer.asOf)}:</p>}
          {answer.looked && <p className="mut">{searched(answer.looked)}</p>}
          <ul className="claims">
            {answer.claims.map((c, i) => (
              <li key={i}>{c.text} {c.sources.map((n) => <sup key={n} className="cite">[{n}]</sup>)}</li>
            ))}
          </ul>
          <h3>Sources</h3>
          <ol className="sources" aria-label="Sources">
            {answer.sources.map((s) => (
              <li key={s.n}>
                <button className="source" onClick={() => open(s)} disabled={!canOpen(s)} title={s.text}>
                  <span className="n">{s.n}</span><span className="tag">{SOURCE_KIND[s.kind]}</span><span className="src-text"><b>{s.title}</b><span className="mut">{s.text}</span></span>
                </button>
              </li>
            ))}
          </ol>
          <p className="mut small">
            {answer.by === 'model' ? 'Answered by the AI from the sources above.'
              : answer.limited ? "Today's AI limit is reached, so the sources are quoted as they are."
              : 'Answered offline: the sources are quoted as they are.'}
          </p>
        </>
      )}
    </div>
  )
}

/**
 * Ask the office (M6): one question, one answer from the records you may see. Each claim shows
 * the numbers of its sources; each source opens where it is kept. When a question fits several
 * records the office asks which one; with nothing relevant it says it has no record. Opens from
 * the top bar, the office's Ada bar, or Ctrl K.
 */
export default function AskPanel() {
  const { open, asked, busy, answer, error } = useAsk()
  const [question, setQuestion] = useState('')
  const input = useRef<HTMLInputElement>(null)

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
  useEffect(() => setQuestion(asked), [asked])
  if (!open) return null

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
        {busy && !answer && <p className="mut pal-line" role="status"><Pal size={22} play="sizeSwap" />Looking through the records you may see…</p>}
        {!busy && !answer && !error && <Examples onPick={submit} />}
        {answer && <Answer answer={answer} busy={busy} onPick={(about) => void ask(answer.question, about)} />}
      </section>
    </div>
  )
}

function Examples({ onPick }: { onPick: (q: string) => void }) {
  const examples = useExamples()
  return (
    <div className="ask-examples">
      <span className="mut">Answers come only from records you may see, with their sources.{examples.length ? ' Try:' : ' There is nothing to ask about yet: it starts with your first client.'}</span>
      {examples.map((q) => <button key={q} className="chip" onClick={() => onPick(q)}>{q}</button>)}
    </div>
  )
}
