import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { create } from 'zustand'
import { useAuth } from '../auth/store'
import { act, loadBrain, loadBrainLines, loadPeople, useClientPick, useRecords, type BrainKind, type BrainLine, type BrainPage } from '../access/data'
import { useMeetingPick } from '../access/MeetingsSection'
import { useApp } from '../app/store'
import { KIND_COLOR, layoutGraph } from './graph'
import Standing from './Standing'

/**
 * The Brain (M7): linked pages for clients, projects, people, decisions, meetings and documents.
 * The office writes their lines from the records and keeps them in step; people edit or add
 * lines, and an edited line is theirs for good. Each line shows its source. On top of a client's
 * or project's page the AI says where things stand, from those lines. The graph shows how pages
 * link; click a page to open it.
 */
const KIND_LABEL: Record<BrainKind, string> = { client: 'Clients', project: 'Projects', person: 'People', decision: 'Decisions', topic: 'Meetings', document: 'Documents' }
const ORDER: BrainKind[] = ['client', 'project', 'person', 'decision', 'topic', 'document']
const SOURCE_LABEL: Record<string, string> = { record: 'record', timeline: 'timeline', meeting: 'meeting', change: 'approved change', chat: 'room chat', person: 'written by a person', document: 'document' }

export const useBrainPick = create<{ id: string | null; filter: string; pick: (id: string | null) => void; setFilter: (f: string) => void }>((set) => ({
  id: null, filter: '', pick: (id) => set({ id }), setFilter: (filter) => set({ filter }),
}))

export function BrainSidebar() {
  const brain = useRecords(loadBrain).data
  const picked = useBrainPick((s) => s.id)
  const pick = useBrainPick((s) => s.pick)
  const filter = useBrainPick((s) => s.filter)
  const setFilter = useBrainPick((s) => s.setFilter)
  if (!brain) return <div className="it muted">{useAuth.getState().me ? 'Loading…' : 'Sign in to see the brain.'}</div>
  const shown = brain.pages.filter((p) => p.title.toLowerCase().includes(filter.trim().toLowerCase()))
  return (
    <div className="brain-side">
      <input className="brain-filter" placeholder="Find a page" aria-label="Find a page" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <button className={picked === null ? 'it on' : 'it'} onClick={() => pick(null)}><span className="it-text">Graph</span><span className="mut">{brain.pages.length}</span></button>
      {ORDER.map((kind) => {
        const pages = shown.filter((p) => p.kind === kind)
        if (!pages.length) return null
        return (
          <Fragment key={kind}>
            <div className="side-group">{KIND_LABEL[kind]}</div>
            {pages.map((p) => (
              <button key={p.id} className={picked === p.id ? 'it on' : 'it'} onClick={() => pick(p.id)}>
                <span className="kind-dot" style={{ background: KIND_COLOR[p.kind] }} /><span className="it-text">{p.title}</span>
              </button>
            ))}
          </Fragment>
        )
      })}
      {!brain.pages.length && <div className="it muted">The brain is empty: it fills in as records, meetings and room notes arrive.</div>}
    </div>
  )
}

/** Text with [[links]] as buttons to their pages (plain text when no such page is visible). */
function Linked({ text, pages }: { text: string; pages: BrainPage[] }) {
  const pick = useBrainPick((s) => s.pick)
  const parts: ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(/\[\[([^[\]]{1,120})\]\]/g)) {
    parts.push(text.slice(last, m.index))
    const target = pages.find((p) => p.title.toLowerCase() === m[1].trim().toLowerCase())
    parts.push(target ? <button key={m.index} className="wikilink" onClick={() => pick(target.id)}>{m[1]}</button> : m[1])
    last = (m.index ?? 0) + m[0].length
  }
  parts.push(text.slice(last))
  return <>{parts}</>
}

function LineRow({ line, pages, canEdit, nameOf, onOpenClient }: { line: BrainLine; pages: BrainPage[]; canEdit: boolean; nameOf: (id: string | null) => string; onOpenClient: (id: string) => void }) {
  const setSection = useApp((s) => s.setSection)
  // Where the line came from, when that is a page somebody can open.
  const from = line.sourceKind === 'meeting' && line.sourceId ? () => { useMeetingPick.getState().pick(line.sourceId!); setSection('meetings') }
    : line.clientId && line.sourceKind !== 'record' && line.sourceKind !== 'document' ? () => onOpenClient(line.clientId!) : null
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(line.text)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    const problem = await act('edit_brain_line', { line: line.id, body: text }, line.clientId ?? undefined)
    setError(problem)
    if (!problem) setEditing(false)
  }
  if (editing) {
    return (
      <li className="brain-line editing">
        <textarea aria-label="Edit line" value={text} maxLength={600} onChange={(e) => setText(e.target.value)} />
        <div className="row">
          <button onClick={() => void save()}>Save</button>
          <button className="ghost" onClick={() => { setEditing(false); setText(line.text) }}>Cancel</button>
          <span className="mut">Saving makes this line yours: the AI will not change it again. Empty it to remove it.</span>
        </div>
        {error && <span className="error" role="alert">{error}</span>}
      </li>
    )
  }
  return (
    <li className={`brain-line ${line.author}`}>
      <span className="txt"><Linked text={line.text} pages={pages} /></span>
      <span className="meta">
        {line.author === 'person'
          ? <span className="tag edited" title={line.editedAt ? new Date(line.editedAt).toLocaleString() : undefined}>{line.sourceKind === 'person' ? 'added' : 'edited'} by {nameOf(line.editedBy)}</span>
          : from
            ? <button className="src" onClick={from}>{SOURCE_LABEL[line.sourceKind] ?? line.sourceKind}</button>
            : <span className="src plain">{SOURCE_LABEL[line.sourceKind] ?? line.sourceKind}</span>}
        {canEdit && <button className="ghost small" aria-label="Edit this line" onClick={() => setEditing(true)}>Edit</button>}
      </span>
    </li>
  )
}

function PageView({ page, pages, backlinks }: { page: BrainPage; pages: BrainPage[]; backlinks: BrainPage[] }) {
  const me = useAuth((s) => s.me)
  const lines = useRecords(() => loadBrainLines(page.id), page.id).data
  const people = useRecords(loadPeople).data ?? []
  const [adding, setAdding] = useState('')
  const [error, setError] = useState<string | null>(null)
  const setSection = useApp((s) => s.setSection)
  const pickClient = useClientPick((s) => s.pick)
  const pick = useBrainPick((s) => s.pick)
  const canEdit = me?.role === 'admin' || me?.role === 'member'
  const nameOf = (id: string | null) => people.find((p) => p.id === id)?.name ?? 'someone'
  const openClient = (id: string) => { pickClient(id); setSection('clients') }
  const add = async () => {
    const problem = await act('add_brain_line', { page: page.id, body: adding }, page.clientId ?? undefined)
    setError(problem)
    if (!problem) setAdding('')
  }
  return (
    <div className="placeholder brain-page">
      <p className="mut brain-kind"><span className="kind-dot" style={{ background: KIND_COLOR[page.kind] }} />{KIND_LABEL[page.kind].replace(/s$/, '').replace('Peopl', 'Person')}{page.clientId && <> · <button className="wikilink" onClick={() => openClient(page.clientId!)}>open the client</button></>}</p>
      <h2>{page.title}</h2>
      {(page.kind === 'client' || page.kind === 'project') && <Standing page={page.id} />}
      {lines === null ? <p className="mut">Loading…</p> : (
        <ul className="brain-lines" aria-label="Lines">
          {lines.map((l) => <LineRow key={l.id + l.text} line={l} pages={pages} canEdit={canEdit} nameOf={nameOf} onOpenClient={openClient} />)}
        </ul>
      )}
      {canEdit && (
        <form className="brain-add" onSubmit={(e) => { e.preventDefault(); void add() }}>
          <input aria-label="Add a line" placeholder="Add a line; link pages with [[Page title]]" maxLength={600} value={adding} onChange={(e) => setAdding(e.target.value)} />
          <button disabled={!adding.trim()}>Add</button>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <section aria-label="Backlinks" className="backlinks">
        <h3>Linked from</h3>
        {backlinks.length ? backlinks.map((b) => <button key={b.id} className="chip" onClick={() => pick(b.id)}><span className="kind-dot" style={{ background: KIND_COLOR[b.kind] }} />{b.title}</button>) : <p className="mut">No page links here yet.</p>}
      </section>
    </div>
  )
}

export function BrainGraph({ pages, links, onOpen }: { pages: BrainPage[]; links: { from: string; to: string }[]; onOpen: (id: string) => void }) {
  const placed = useMemo(() => layoutGraph(pages, links), [pages, links])
  const [hover, setHover] = useState<string | null>(null)
  const W = 900, H = 600
  const at = new Map(placed.map((p) => [p.id, p]))
  const near = new Set(hover ? links.flatMap((l) => (l.from === hover ? [l.to] : l.to === hover ? [l.from] : [])) : [])
  return (
    <svg className="brain-graph" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Graph of ${pages.length} pages and ${links.length} links`}>
      {links.map((l, i) => {
        const a = at.get(l.from), b = at.get(l.to)
        if (!a || !b) return null
        const lit = hover && (l.from === hover || l.to === hover)
        return <line key={i} x1={a.x * W} y1={a.y * H} x2={b.x * W} y2={b.y * H} className={lit ? 'edge lit' : 'edge'} />
      })}
      {placed.map((p) => {
        const r = 5 + Math.min(p.degree, 10) * 1.2
        const dim = hover && hover !== p.id && !near.has(p.id)
        return (
          <g key={p.id} className={dim ? 'node dim' : 'node'} transform={`translate(${p.x * W} ${p.y * H})`}
            onMouseEnter={() => setHover(p.id)} onMouseLeave={() => setHover(null)} onClick={() => onOpen(p.id)}>
            <circle r={r} fill={KIND_COLOR[p.kind]} />
            {(p.degree >= 3 || hover === p.id || near.has(p.id)) && <text y={-r - 4} textAnchor="middle">{p.title}</text>}
          </g>
        )
      })}
    </svg>
  )
}

export function BrainMain() {
  const me = useAuth((s) => s.me)
  const brain = useRecords(loadBrain).data
  const picked = useBrainPick((s) => s.id)
  const pick = useBrainPick((s) => s.pick)
  if (me?.role === 'guest') return <div className="placeholder"><h2>Brain</h2><p className="mut">Guests do not see the company brain.</p></div>
  if (!brain) return <div className="placeholder"><h2>Brain</h2><p className="mut">{me ? 'Loading…' : 'Sign in to see the brain.'}</p></div>
  const page = brain.pages.find((p) => p.id === picked)
  if (page) {
    const backlinks = brain.links.filter((l) => l.to === page.id).map((l) => brain.pages.find((p) => p.id === l.from)).filter((p): p is BrainPage => Boolean(p))
    return <PageView key={page.id} page={page} pages={brain.pages} backlinks={backlinks} />
  }
  return (
    <div className="placeholder brain-home">
      <h2>Brain</h2>
      <p className="mut">{brain.pages.length} pages, {brain.links.length} links. The office writes them from its records, meetings, documents and decisions noted in client rooms; people edit them. Hover a page to see its links, click to open it.</p>
      <div className="legend">{ORDER.map((k) => <span key={k}><span className="kind-dot" style={{ background: KIND_COLOR[k] }} />{KIND_LABEL[k]}</span>)}</div>
      <BrainGraph pages={brain.pages} links={brain.links} onOpen={pick} />
    </div>
  )
}
