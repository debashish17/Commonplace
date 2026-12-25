import type { AskSource } from '@office/shared'
import { useClientPick } from '../access/data'
import { useMeetingPick } from '../access/MeetingsSection'
import { useApp } from '../app/store'
import { supabase } from '../auth/store'
import { useBrainPick } from '../brain/BrainSection'

/** What each kind of source is called where it is cited. */
export const SOURCE_KIND: Record<AskSource['kind'], string> = {
  client: 'Client', project: 'Project', milestone: 'Milestone', task: 'Task', promise: 'Promise', timeline: 'Timeline', topic: 'Meeting', brain: 'Brain', change: 'Change', document: 'Document',
}

/** Kinds with a page of their own; the rest are shown on their client's page. */
const OWN_PAGE = new Set<AskSource['kind']>(['topic', 'brain', 'document'])
export const canOpen = (s: AskSource): boolean => Boolean(s.clientId) || OWN_PAGE.has(s.kind)

async function one(query: PromiseLike<{ data: Record<string, unknown>[] | null }>, column: string): Promise<string | null> {
  const row = (await query).data?.[0]
  return row?.[column] ? String(row[column]) : null
}

/** Go to where a source is kept: its meeting, its page of the brain, or its client. */
export async function openSource(s: AskSource): Promise<void> {
  const { setSection } = useApp.getState()
  if (supabase && s.kind === 'topic') {
    const meeting = await one(supabase.from('meeting_topics').select('meeting_id').eq('id', s.refId), 'meeting_id')
    if (meeting) {
      useMeetingPick.getState().pick(meeting)
      return setSection('meetings')
    }
  }
  if (supabase && (s.kind === 'brain' || s.kind === 'document')) {
    const page = s.kind === 'brain'
      ? await one(supabase.from('brain_lines').select('page_id').eq('id', s.refId), 'page_id')
      : await one(supabase.from('brain_pages').select('id').eq('key', `document:${s.refId}`), 'id')
    if (page) {
      useBrainPick.getState().pick(page)
      return setSection('brain')
    }
  }
  if (!s.clientId) return
  useClientPick.getState().pick(s.clientId)
  setSection('clients')
}
