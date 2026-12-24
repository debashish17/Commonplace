import { useState } from 'react'
import {
  APPROVER,
  CLIENT_STATUS_LABEL,
  ClientStatus,
  MILESTONE_STATUS_LABEL,
  MilestoneStatus,
  PROMISE_STATUS_LABEL,
  PromiseStatus,
  ROLE_LABEL,
  TASK_STATUS_LABEL,
  TaskStatus,
  abilitiesFor,
  canChangeEveryday,
  canChangeImportant,
  roomChannel,
  shortDate,
  zoneDisplayName,
  type ChangeRequest,
} from '@office/shared'
import { useApp } from '../app/store'
import type { Me } from '../auth/store'
import { notify } from '../net/room'
import ChangeCard from './ChangeCard'
import {
  accessOf,
  loadClientRecords,
  loadPeople,
  loadRooms,
  propose,
  useRecords,
  type ClientRow,
  type PersonRow,
} from './data'

/** Send a change and say what happened: saved, or sent to whoever approves it. */
async function save(request: ChangeRequest): Promise<void> {
  const result = await propose(request)
  if (!result.ok) notify(result.error)
  else if (result.status === 'pending') notify(`Sent for approval: ${APPROVER[result.kind]} approves this.`)
  else if (result.status === 'stale') notify('Someone changed that record first; reload and try again.')
}

const Important = () => <span className="imp" title="Needs the Lead or an admin">◆</span>

function DateField({ value, label, onSave }: { value: string | null; label: string; onSave: (v: string | null) => void }) {
  return (
    <input type="date" className="date" aria-label={label} defaultValue={value ?? ''} key={value ?? ''}
      onBlur={(e) => { const v = e.target.value || null; if (v !== value) onSave(v) }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
  )
}

function AddRow({ placeholder, label, onAdd }: { placeholder: string; label: string; onAdd: (text: string) => void }) {
  const [text, setText] = useState('')
  return (
    <form className="add-row" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onAdd(text.trim()); setText('') } }}>
      <input aria-label={label} placeholder={placeholder} value={text} maxLength={200} onChange={(e) => setText(e.target.value)} />
      <button className="mini" type="submit" disabled={!text.trim()}>Add</button>
    </form>
  )
}

function OwnerSelect({ value, people, label, onSave }: { value: string | null; people: PersonRow[]; label: string; onSave: (id: string | null, name: string) => void }) {
  return (
    <select aria-label={label} value={value ?? ''} onChange={(e) => onSave(e.target.value || null, people.find((p) => p.id === e.target.value)?.name ?? 'nobody')}>
      <option value="">Nobody</option>
      {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  )
}

export default function ClientPage({ client, me }: { client: ClientRow; me: Me }) {
  const projectIds = client.projects.map((p) => p.id)
  const records = useRecords(() => loadClientRecords(client.id, projectIds), client.id).data
  const people = useRecords(loadPeople).data ?? []
  const rooms = useRecords(loadRooms).data ?? []
  const openChannel = useApp((s) => s.openChannel)
  const access = accessOf(client, me.id)
  const can = abilitiesFor(me.role, access)
  const staff = people.filter((p) => p.role !== 'guest')
  const nameOf = (id: string | null) => people.find((p) => p.id === id)?.name ?? (id ? 'Someone' : 'Nobody')
  const room = rooms.find((r) => r.clientId === client.id || (r.projectId && projectIds.includes(r.projectId)))
  const pending = records?.changes.filter((c) => c.status === 'pending') ?? []
  const mayApprove = (kind: 'everyday' | 'important') => (kind === 'important' ? canChangeImportant : canChangeEveryday)(me.role, access)

  return (
    <div className="placeholder client-page">
      <header className="client-head">
        <h2>{client.name}</h2>
        <select aria-label="Client status" className={`status-pill ${client.status}`} value={client.status}
          onChange={(e) => void save({ target: 'client', action: 'update', targetId: client.id, fields: { status: e.target.value },
            summary: `Status: ${CLIENT_STATUS_LABEL[e.target.value as ClientStatus]}` })}>
          {ClientStatus.options.map((st) => <option key={st} value={st}>{CLIENT_STATUS_LABEL[st]}</option>)}
        </select>
        <Important />
        {client.isPrivate && <span className="tag">Private</span>}
      </header>
      <p className="mut">
        {client.contact.name ? <>Contact: {client.contact.name}{client.contact.role ? `, ${client.contact.role}` : ''}{client.contact.email ? ` · ${client.contact.email}` : ''}</> : 'No contact yet.'}
        {' · '}Lead: {nameOf(client.team.find((t) => t.isLead)?.personId ?? null)}
        {' · '}Team: {client.team.filter((t) => !t.isLead).map((t) => nameOf(t.personId)).join(', ') || 'nobody else'}
      </p>
      <p className="mut">
        {room ? <>Room: <strong>{zoneDisplayName(room.zoneId)}</strong> <button className="mini" onClick={() => openChannel(roomChannel(room.zoneId))}>Open room chat</button></>
          : 'No room yet: an admin can give it one (Admin · Rooms for clients).'}
      </p>

      {pending.length > 0 && (
        <section aria-label="Waiting for approval">
          <h3>Waiting for approval ({pending.length})</h3>
          {pending.map((c) => <ChangeCard key={c.id} change={c} clientName={client.name} canDecide={mayApprove(c.kind)} nameOf={nameOf} />)}
        </section>
      )}

      {client.projects.map((project) => (
        <section key={project.id} aria-label={`Project ${project.name}`}>
          <h3>{project.name}</h3>
          <table className="records">
            <tbody>
              {records?.milestones.filter((m) => m.projectId === project.id).map((m) => (
                <tr key={m.id} className="milestone">
                  <td>◇ {m.name} <Important /></td>
                  <td>
                    <DateField value={m.dueDate} label={`${m.name} date`} onSave={(v) => void save({ target: 'milestone', action: 'update', targetId: m.id,
                      fields: { due_date: v }, summary: v ? `Move ${m.name} to ${shortDate(v)}` : `${m.name}: no date` })} />
                  </td>
                  <td>
                    <select aria-label={`${m.name} status`} value={m.status} onChange={(e) => void save({ target: 'milestone', action: 'update', targetId: m.id,
                      fields: { status: e.target.value }, summary: `${m.name}: ${MILESTONE_STATUS_LABEL[e.target.value as MilestoneStatus]}` })}>
                      {MilestoneStatus.options.map((st) => <option key={st} value={st}>{MILESTONE_STATUS_LABEL[st]}</option>)}
                    </select>
                  </td>
                  <td />
                </tr>
              ))}
              {records?.tasks.filter((t) => t.projectId === project.id).map((t) => (
                <tr key={t.id} className={`task ${t.status}`}>
                  <td>{t.title}{t.note && <div className="mut">{t.note}</div>}</td>
                  <td>
                    <DateField value={t.dueDate} label={`${t.title} due`} onSave={(v) => void save({ target: 'task', action: 'update', targetId: t.id,
                      fields: { due_date: v }, summary: v ? `${t.title}: due ${shortDate(v)}` : `${t.title}: no due date` })} />
                  </td>
                  <td>
                    <select aria-label={`${t.title} status`} value={t.status} onChange={(e) => void save({ target: 'task', action: 'update', targetId: t.id,
                      fields: { status: e.target.value }, summary: `${t.title}: ${TASK_STATUS_LABEL[e.target.value as TaskStatus].toLowerCase()}` })}>
                      {TaskStatus.options.map((st) => <option key={st} value={st}>{TASK_STATUS_LABEL[st]}</option>)}
                    </select>
                  </td>
                  <td>
                    <OwnerSelect value={t.ownerId} people={staff} label={`${t.title} owner`} onSave={(id, name) => void save({ target: 'task', action: 'update', targetId: t.id,
                      fields: { owner_id: id }, summary: `${t.title}: now ${name}'s` })} />
                    <button className="mini ghost" aria-label={`Delete ${t.title}`} title="Delete (needs the Lead or an admin)"
                      onClick={() => void save({ target: 'task', action: 'delete', targetId: t.id, fields: {}, summary: `Delete task: ${t.title}` })}>✕</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <AddRow label={`New task for ${project.name}`} placeholder="Add a task…" onAdd={(title) => void save({ target: 'task', action: 'create', targetId: null,
            fields: { project_id: project.id, title, owner_id: me.id }, summary: `New task: ${title}` })} />
        </section>
      ))}

      <section aria-label="Promises">
        <h3>Promises to {client.name}</h3>
        <table className="records">
          <tbody>
            {records?.promises.map((p) => (
              <tr key={p.id} className={`promise ${p.status}`}>
                <td>{p.text}</td>
                <td className="mut">{p.dueDate ? `by ${shortDate(p.dueDate)}` : ''}</td>
                <td>
                  <select aria-label={`Promise: ${p.text}`} value={p.status} onChange={(e) => void save({ target: 'promise', action: 'update', targetId: p.id,
                    fields: { status: e.target.value }, summary: `Promise ${PROMISE_STATUS_LABEL[e.target.value as PromiseStatus].toLowerCase()}: ${p.text}` })}>
                    {PromiseStatus.options.map((st) => <option key={st} value={st}>{PROMISE_STATUS_LABEL[st]}</option>)}
                  </select>
                </td>
                <td className="mut">{nameOf(p.ownerId)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <AddRow label={`New promise to ${client.name}`} placeholder="Add a promise…" onAdd={(text) => void save({ target: 'promise', action: 'create', targetId: null,
          fields: { client_id: client.id, text, owner_id: me.id }, summary: `Promise: ${text}` })} />
      </section>

      <section aria-label="Timeline">
        <h3>Timeline</h3>
        <ul className="plain timeline">
          {records?.timeline.map((t) => (
            <li key={t.id}><span className="mut">{shortDate(t.at)}</span> {t.text} <span className="mut">· {nameOf(t.actorId)}</span></li>
          ))}
          {records?.timeline.length === 0 && <li className="mut">Nothing yet.</li>}
        </ul>
      </section>

      <section aria-label="What you can do">
        <h3>What you can do here, as {me.isOwner ? 'Owner' : ROLE_LABEL[me.role]}{access.mine === 'lead' ? ' and Lead' : ''}</h3>
        <ul className="plain checks">{can.map((line) => <li key={line}>{line}</li>)}</ul>
        <p className="mut"><Important /> marks changes that need the Lead or an admin; anything else you change {mayApprove('everyday') ? 'saves at once' : 'waits for someone on the team'}.</p>
      </section>
    </div>
  )
}
