import {
  MILESTONE_STATUS_LABEL,
  MilestoneStatus,
  TASK_STATUS_LABEL,
  TaskStatus,
  shortDate,
} from '@office/shared'
import type { ClientRecords, Milestone, PersonRow, Task } from '../data'
import { AddRow, DateField, EditableText, Important, OwnerSelect, save } from './fields'

function MilestoneRow({ m }: { m: Milestone }) {
  const update = (fields: Record<string, string | null>, summary: string) => void save({ target: 'milestone', action: 'update', targetId: m.id, fields, summary })
  return (
    <tr className="milestone">
      <td>◇ {m.name} <Important /></td>
      <td><DateField value={m.dueDate} label={`${m.name} date`} onSave={(v) => update({ due_date: v }, v ? `Move ${m.name} to ${shortDate(v)}` : `${m.name}: no date`)} /></td>
      <td>
        <select aria-label={`${m.name} status`} value={m.status} onChange={(e) => update({ status: e.target.value }, `${m.name}: ${MILESTONE_STATUS_LABEL[e.target.value as MilestoneStatus]}`)}>
          {MilestoneStatus.options.map((st) => <option key={st} value={st}>{MILESTONE_STATUS_LABEL[st]}</option>)}
        </select>
      </td>
      <td />
    </tr>
  )
}

function TaskRow({ t, staff }: { t: Task; staff: PersonRow[] }) {
  const update = (fields: Record<string, string | null>, summary: string) => void save({ target: 'task', action: 'update', targetId: t.id, fields, summary: summary.slice(0, 300) })
  return (
    <tr className={`task ${t.status}`}>
      <td>
        {t.title}
        <div className="mut note"><EditableText value={t.note} label={`${t.title} note`} empty="Add a note" maxLength={500} onSave={(note) => update({ note }, note ? `${t.title}: note “${note}”` : `${t.title}: note removed`)} /></div>
      </td>
      <td><DateField value={t.dueDate} label={`${t.title} due`} onSave={(v) => update({ due_date: v }, v ? `${t.title}: due ${shortDate(v)}` : `${t.title}: no due date`)} /></td>
      <td>
        <select aria-label={`${t.title} status`} value={t.status} onChange={(e) => update({ status: e.target.value }, `${t.title}: ${TASK_STATUS_LABEL[e.target.value as TaskStatus].toLowerCase()}`)}>
          {TaskStatus.options.map((st) => <option key={st} value={st}>{TASK_STATUS_LABEL[st]}</option>)}
        </select>
      </td>
      <td>
        <OwnerSelect value={t.ownerId} people={staff} label={`${t.title} owner`} onSave={(id, name) => update({ owner_id: id }, id ? `${t.title}: now ${name}'s` : `${t.title}: nobody's`)} />
        <button className="mini ghost" aria-label={`Delete ${t.title}`} title="Delete (needs the Lead or an admin)"
          onClick={() => void save({ target: 'task', action: 'delete', targetId: t.id, fields: {}, summary: `Delete task: ${t.title}` })}>✕</button>
      </td>
    </tr>
  )
}

/** One project: its milestones and tasks, each editable where it stands. */
export default function Project({ project, records, staff, me }: { project: { id: string; name: string }; records: ClientRecords | null; staff: PersonRow[]; me: string }) {
  const milestones = records?.milestones.filter((m) => m.projectId === project.id) ?? []
  const tasks = records?.tasks.filter((t) => t.projectId === project.id) ?? []
  return (
    <section aria-label={`Project ${project.name}`}>
      <h3>{project.name}</h3>
      <table className="records">
        <tbody>
          {milestones.map((m) => <MilestoneRow key={m.id} m={m} />)}
          {tasks.map((t) => <TaskRow key={t.id} t={t} staff={staff} />)}
        </tbody>
      </table>
      {records && milestones.length + tasks.length === 0 && <p className="mut">Nothing here yet: add the first milestone or task.</p>}
      <div className="add-rows">
        <AddRow label={`New task for ${project.name}`} placeholder="Add a task…" onAdd={(title) => void save({ target: 'task', action: 'create', targetId: null,
          fields: { project_id: project.id, title, owner_id: me }, summary: `New task: ${title}` })} />
        <AddRow dated label={`New milestone for ${project.name}`} placeholder="Add a milestone…" onAdd={(name, date) => void save({ target: 'milestone', action: 'create', targetId: null,
          fields: { project_id: project.id, name, due_date: date }, summary: `New milestone: ${name}${date ? `, ${shortDate(date)}` : ''}` })} />
      </div>
    </section>
  )
}
