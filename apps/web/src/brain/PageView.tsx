import { useMemo, useState } from 'react'
import { useAuth } from '../auth/store'
import { act, dayOf, loadBrainLines, loadPeople, useClientPick, useRecords, type BrainLine, type BrainLink, type BrainPage } from '../access/data'
import { useMeetingPick } from '../access/MeetingsSection'
import { useApp } from '../app/store'
import BrainGraph from './BrainGraph'
import { around, KIND_COLOR, KIND_NAME } from './graph'
import { fileName, lineMarkdown, pageMarkdown } from './markdown'
import Standing from './Standing'
import Written from './Written'

const SOURCE_LABEL: Record<string, string> = { record: 'record', timeline: 'timeline', meeting: 'meeting', change: 'approved change', chat: 'room chat', person: 'written by a person', document: 'document' }

type Open = (id: string) => void

const openClient: Open = (id) => { useClientPick.getState().pick(id); useApp.getState().setSection('clients') }

/** Where a line came from, when that is a page somebody can open. */
function sourceLink(line: BrainLine): (() => void) | null {
  if (line.sourceKind === 'meeting' && line.sourceId) return () => { useMeetingPick.getState().pick(line.sourceId!); useApp.getState().setSection('meetings') }
  return line.clientId && line.sourceKind !== 'record' && line.sourceKind !== 'document' ? () => openClient(line.clientId!) : null
}

function LineRow({ line, pages, canEdit, source, onOpen }: { line: BrainLine; pages: BrainPage[]; canEdit: boolean; source: string; onOpen: Open }) {
  const from = sourceLink(line)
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
      <span className="txt"><Written markdown={lineMarkdown(line)} pages={pages} onOpen={onOpen} /></span>
      <span className="meta">
        {line.author === 'person'
          ? <span className="tag edited" title={line.editedAt ? new Date(line.editedAt).toLocaleString() : undefined}>{source}</span>
          : from ? <button className="src" onClick={from}>{source}</button> : <span className="src plain">{source}</span>}
        {canEdit && <button className="ghost small" aria-label="Edit this line" onClick={() => setEditing(true)}>Edit</button>}
      </span>
    </li>
  )
}

/** Hand the page out as the file it is, to keep or to open in Obsidian. */
function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }))
  Object.assign(document.createElement('a'), { href: url, download: name }).click()
  URL.revokeObjectURL(url)
}

/** A page as a note: its Markdown rendered, or as the file it is. */
function Note({ page, pages, onOpen }: { page: BrainPage; pages: BrainPage[]; onOpen: Open }) {
  const me = useAuth((s) => s.me)
  const lines = useRecords(() => loadBrainLines(page.id), page.id).data
  const people = useRecords(loadPeople).data ?? []
  const [asFile, setAsFile] = useState(false)
  const [adding, setAdding] = useState('')
  const [error, setError] = useState<string | null>(null)
  const canEdit = me?.role === 'admin' || me?.role === 'member'
  const sourceOf = (line: BrainLine) => line.author === 'person'
    ? `${line.sourceKind === 'person' ? 'added' : 'edited'} by ${people.find((p) => p.id === line.editedBy)?.name ?? 'someone'}`
    : SOURCE_LABEL[line.sourceKind] ?? line.sourceKind
  const add = async () => {
    const problem = await act('add_brain_line', { page: page.id, body: adding }, page.clientId ?? undefined)
    setError(problem)
    if (!problem) setAdding('')
  }
  const name = fileName(page.title)
  const file = lines && pageMarkdown(page, lines, sourceOf)
  return (
    <article className="note">
      <header>
        <span className="kind-dot" style={{ background: KIND_COLOR[page.kind] }} />
        <b className="note-file">{name}</b>
        <span className="mut">{KIND_NAME[page.kind]} · updated {dayOf(page.updatedAt)}{page.clientId && <> · <button className="wikilink" onClick={() => openClient(page.clientId!)}>open the client</button></>}</span>
        <span className="note-actions">
          <span className="seg" role="group" aria-label="Show the page as">
            <button aria-pressed={!asFile} onClick={() => setAsFile(false)}>Page</button>
            <button aria-pressed={asFile} onClick={() => setAsFile(true)}>Markdown</button>
          </span>
          <button className="mini" disabled={!file} onClick={() => download(name, file!)}>Download</button>
        </span>
      </header>
      {asFile ? <pre aria-label={name}>{file ?? 'Loading…'}</pre> : (
        <div className="note-body">
          <h2>{page.title}</h2>
          {(page.kind === 'client' || page.kind === 'project') && <Standing page={page.id} />}
          {lines === null ? <p className="mut">Loading…</p> : (
            <ul className="brain-lines" aria-label="Lines">
              {lines.map((l) => <LineRow key={l.id + l.text} line={l} pages={pages} canEdit={canEdit} source={sourceOf(l)} onOpen={onOpen} />)}
            </ul>
          )}
          {canEdit && (
            <form className="brain-add" onSubmit={(e) => { e.preventDefault(); void add() }}>
              <input aria-label="Add a line" placeholder="Add a line; link pages with [[Page title]]" maxLength={600} value={adding} onChange={(e) => setAdding(e.target.value)} />
              <button disabled={!adding.trim()}>Add</button>
            </form>
          )}
          {error && <p className="error" role="alert">{error}</p>}
        </div>
      )}
    </article>
  )
}

/** A page of the brain, and beside it what it is linked with: as a small graph, and the pages that link here. */
export default function PageView({ page, pages, links, onOpen }: { page: BrainPage; pages: BrainPage[]; links: BrainLink[]; onOpen: Open }) {
  const local = useMemo(() => around(page.id, pages, links), [page.id, pages, links])
  const backlinks = links.filter((l) => l.to === page.id).flatMap((l) => pages.find((p) => p.id === l.from) ?? [])
  return (
    <div className="brain-page">
      <Note key={page.id} page={page} pages={pages} onOpen={onOpen} />
      <aside>
        <BrainGraph pages={local.pages} links={local.links} focus={page.id} onOpen={onOpen} />
        <section aria-label="Backlinks" className="backlinks">
          <h3>Linked from</h3>
          {backlinks.length ? backlinks.map((b) => <button key={b.id} className="chip" onClick={() => onOpen(b.id)}><span className="kind-dot" style={{ background: KIND_COLOR[b.kind] }} />{b.title}</button>) : <p className="mut">No page links here yet.</p>}
        </section>
      </aside>
    </div>
  )
}
