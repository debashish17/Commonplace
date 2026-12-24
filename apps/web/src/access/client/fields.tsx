import { useState } from 'react'
import { APPROVER, type ChangeRequest } from '@office/shared'
import { notify } from '../../net/room'
import { propose, type PersonRow } from '../data'

/** Send a change and say what happened: saved, or sent to whoever approves it. Resolves to true when it went in. */
export async function save(request: ChangeRequest): Promise<boolean> {
  const result = await propose(request)
  if (!result.ok) notify(result.error)
  else if (result.status === 'pending') notify(`Sent for approval: ${APPROVER[result.kind]} approves this.`)
  else if (result.status === 'stale') notify('Someone changed that record first; reload and try again.')
  return result.ok
}

/** Run office changes, keeping the last refusal to show beside them. */
export function useAct() {
  const [error, setError] = useState<string | null>(null)
  const run = (p: Promise<string | null>) => void p.then(setError)
  return { error, run }
}

export const Important = () => <span className="imp" title="Needs the Lead or an admin">◆</span>

export function DateField({ value, label, onSave }: { value: string | null; label: string; onSave: (v: string | null) => void }) {
  return (
    <input type="date" className="date" aria-label={label} defaultValue={value ?? ''} key={value ?? ''}
      onBlur={(e) => { const v = e.target.value || null; if (v !== value) onSave(v) }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
  )
}

/** A line to add something; `dated` asks for its date too, once there is something to date. */
export function AddRow({ placeholder, label, dated, maxLength, onAdd }: { placeholder: string; label: string; dated?: boolean; maxLength?: number; onAdd: (text: string, date: string | null) => void }) {
  const [text, setText] = useState('')
  const [date, setDate] = useState('')
  return (
    <form className="add-row" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onAdd(text.trim(), date || null); setText(''); setDate('') } }}>
      <input aria-label={label} placeholder={placeholder} value={text} maxLength={maxLength ?? (dated ? 120 : 200)} onChange={(e) => setText(e.target.value)} />
      {dated && text.trim() && <input type="date" aria-label={`${label}: date`} value={date} onChange={(e) => setDate(e.target.value)} />}
      <button className="mini" type="submit" disabled={!text.trim()}>Add</button>
    </form>
  )
}

export function OwnerSelect({ value, people, label, onSave }: { value: string | null; people: PersonRow[]; label: string; onSave: (id: string | null, name: string) => void }) {
  return (
    <select aria-label={label} value={value ?? ''} onChange={(e) => onSave(e.target.value || null, people.find((p) => p.id === e.target.value)?.name ?? 'nobody')}>
      <option value="">Nobody</option>
      {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  )
}

/** Text that becomes a field when you click it; Enter or leaving it saves, Escape does not. */
export function EditableText({ value, label, empty, maxLength, onSave }: { value: string | null; label: string; empty: string; maxLength: number; onSave: (v: string | null) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  if (draft === null) {
    return <button className={value ? 'as-text' : 'as-text reveal'} aria-label={label} title="Click to edit" onClick={() => setDraft(value ?? '')}>{value || empty}</button>
  }
  const done = (keep: boolean) => {
    const next = draft.trim() || null
    setDraft(null)
    if (keep && next !== value) onSave(next)
  }
  return (
    <input className="as-text-edit" autoFocus aria-label={label} value={draft} maxLength={maxLength} onChange={(e) => setDraft(e.target.value)}
      onBlur={() => done(true)} onKeyDown={(e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false) }} />
  )
}
