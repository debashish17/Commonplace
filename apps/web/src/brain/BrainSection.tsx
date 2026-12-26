import { Fragment, lazy, Suspense } from 'react'
import { create } from 'zustand'
import { useAuth } from '../auth/store'
import { loadBrain, useRecords, type BrainKind } from '../access/data'
import { KIND_COLOR, KIND_LABEL } from './graph'

// Fetched when the Brain is first opened: they bring the graph and Markdown libraries.
const BrainGraph = lazy(() => import('./BrainGraph'))
const PageView = lazy(() => import('./PageView'))

/**
 * The Brain (M7): linked pages for clients, projects, people, decisions, meetings and documents.
 * The office writes their lines from the records and keeps them in step; people edit or add
 * lines, and an edited line is theirs for good. Each line shows its source. On top of a client's
 * or project's page the AI says where things stand, from those lines. The graph shows how pages
 * link; a click opens a page as a Markdown note (PageView.tsx).
 */
const ORDER: BrainKind[] = ['client', 'project', 'person', 'decision', 'topic', 'document']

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

export function BrainMain() {
  const me = useAuth((s) => s.me)
  const brain = useRecords(loadBrain).data
  const picked = useBrainPick((s) => s.id)
  const pick = useBrainPick((s) => s.pick)
  if (!brain?.pages.length) return <div className="placeholder"><h2>Brain</h2><p className="mut">{!me ? 'Sign in to see the brain.' : brain ? 'No pages yet: the office writes the first ones from its records, meetings, documents and decisions noted in client rooms.' : 'Loading…'}</p></div>
  const page = brain.pages.find((p) => p.id === picked)
  if (page) return <Suspense fallback={null}><PageView page={page} pages={brain.pages} links={brain.links} onOpen={pick} /></Suspense>
  return (
    <div className="placeholder brain-home">
      <h2>Brain</h2>
      <p className="mut">{brain.pages.length} pages, {brain.links.length} links. The office writes them from its records, meetings, documents and decisions noted in client rooms; people edit them. Drag a page to move it, scroll to come closer, click it to open it.</p>
      <div className="legend">{ORDER.map((k) => <span key={k}><span className="kind-dot" style={{ background: KIND_COLOR[k] }} />{KIND_LABEL[k]}</span>)}</div>
      <Suspense fallback={<div className="brain-graph" />}><BrainGraph pages={brain.pages} links={brain.links} onOpen={pick} /></Suspense>
    </div>
  )
}
