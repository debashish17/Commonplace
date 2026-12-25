import { useState } from 'react'
import { CLIENT_STATUS_LABEL, ClientStatus, ROLE_LABEL, abilitiesFor, canChangeEveryday, canChangeImportant, roomChannel } from '@office/shared'
import { useApp } from '../app/store'
import { useMayEnter } from '../app/home/channels'
import type { Me } from '../auth/store'
import { roomName } from '../net/room'
import Standing from '../brain/Standing'
import ChangeCard from './ChangeCard'
import Contact from './client/Contact'
import Project from './client/Project'
import Promises from './client/Promises'
import TeamEditor from './client/Team'
import { AddRow, EditableText, Important, save, useAct } from './client/fields'
import { accessOf, act, dayOf, loadBrainPageOf, loadClientRecords, loadPeople, loadRooms, useRecords, type ClientRow } from './data'

/** A client's record (M4): how it stands, what waits, its projects and promises, and what happened. */
export default function ClientPage({ client, me }: { client: ClientRow; me: Me }) {
  const projectIds = client.projects.map((p) => p.id)
  const records = useRecords(() => loadClientRecords(client.id, projectIds), `${client.id}:${projectIds.join()}`).data
  const people = useRecords(loadPeople).data ?? []
  const rooms = useRecords(loadRooms).data ?? []
  const page = useRecords(() => loadBrainPageOf(client.id), client.id).data
  const [team, setTeam] = useState(false)
  const { error, run } = useAct()
  const openChannel = useApp((s) => s.openChannel)
  const mayEnter = useMayEnter()
  const access = accessOf(client, me.id)
  const staff = people.filter((p) => p.role !== 'guest')
  const nameOf = (id: string | null) => people.find((p) => p.id === id)?.name ?? (id ? 'Someone who left' : 'Nobody')
  const room = rooms.find((r) => r.clientId === client.id || (r.projectId && projectIds.includes(r.projectId)))
  const leads = canChangeImportant(me.role, access)

  return (
    <div className="placeholder client-page">
      <header className="client-head">
        <h2>{leads ? <EditableText value={client.name} label="Client name" maxLength={80} onSave={(name) => run(act('rename_client', { client: client.id, new_name: name }, client.id))} /> : client.name}</h2>
        <select aria-label="Client status" className={`status-pill ${client.status}`} value={client.status}
          onChange={(e) => void save({ target: 'client', action: 'update', targetId: client.id, fields: { status: e.target.value },
            summary: `Status: ${CLIENT_STATUS_LABEL[e.target.value as ClientStatus]}` })}>
          {ClientStatus.options.map((st) => <option key={st} value={st}>{CLIENT_STATUS_LABEL[st]}</option>)}
        </select>
        <Important />
        {client.isPrivate && <span className="tag">Private</span>}
      </header>
      <p className="mut client-facts">
        <Contact client={client} />
        <span>Lead: {nameOf(client.team.find((t) => t.isLead)?.personId ?? null)}
          {' · '}Team: {client.team.filter((t) => !t.isLead).map((t) => nameOf(t.personId)).join(', ') || 'nobody else'}
          {leads && <> <button className="linkish" aria-expanded={team} onClick={() => setTeam(!team)}>{team ? 'Done' : 'Change team'}</button></>}</span>
        <span>{room ? <>Room: <strong>{roomName(room.zoneId)}</strong> {mayEnter(room.zoneId) && <button className="linkish" onClick={() => openChannel(roomChannel(room.zoneId))}>Open room chat</button>}</>
          : `No room yet${me.role === 'admin' ? ': give it one under Admin, Rooms for clients' : ''}.`}</span>
      </p>
      {team && leads && <TeamEditor client={client} staff={staff} me={me.id} />}

      {page && <Standing page={page} />}

      {records !== null && records.waiting.length > 0 && (
        <section aria-label="Waiting for approval">
          <h3>Waiting for approval ({records.waiting.length})</h3>
          {records.waiting.map((c) => <ChangeCard key={c.id} change={c} />)}
        </section>
      )}

      {client.projects.map((project) => <Project key={project.id} project={project} records={records} staff={staff} me={me.id} leads={leads} />)}
      {leads && (
        <section aria-label="New project">
          {client.projects.length === 0 && <><h3>Projects</h3><p className="mut">Work for {client.name} lives in projects: each has its own milestones and tasks.</p></>}
          <AddRow label={`New project for ${client.name}`} placeholder={client.projects.length ? 'Add another project…' : 'Name the first project…'} maxLength={80}
            onAdd={(name) => run(act('create_project', { client: client.id, project_name: name }, client.id))} />
          {error && <p className="error" role="alert">{error}</p>}
        </section>
      )}
      {!leads && client.projects.length === 0 && <section><h3>Projects</h3><p className="mut">None yet. The Lead or an admin adds them.</p></section>}

      <Promises client={client} promises={records?.promises} staff={staff} me={me.id} />

      <section aria-label="Timeline">
        <h3>Timeline</h3>
        <ul className="plain timeline">
          {records?.timeline.map((t) => (
            <li key={t.id}><span className="mut">{dayOf(t.at)}</span> {t.text} {t.actorId && <span className="mut">· {nameOf(t.actorId)}</span>}</li>
          ))}
          {records?.timeline.length === 0 && <li className="mut">Nothing yet.</li>}
        </ul>
      </section>

      <section aria-label="What you can do">
        <h3>What you can do here, as {me.isOwner ? 'Owner' : ROLE_LABEL[me.role]}{access.mine === 'lead' ? ' and Lead' : ''}</h3>
        <ul className="plain checks">{abilitiesFor(me.role, access).map((line) => <li key={line}>{line}</li>)}</ul>
        <p className="mut"><Important /> marks changes that need the Lead or an admin; anything else you change {canChangeEveryday(me.role, access) ? 'saves at once' : 'waits for someone on the team'}.</p>
      </section>
    </div>
  )
}
