import { NO_RECORD, QUESTION_MAX, type AskResponse } from '@office/shared'
import { create } from 'zustand'
import { supabase } from '../auth/store'
import { serverUrl } from '../net/room'

/** Ask the office (M6): the dialog's state and the one call to the server's /ask. */
type Ask = {
  open: boolean
  busy: boolean
  answer: AskResponse | null
  error: string | null
}
export const useAsk = create<Ask>(() => ({ open: false, busy: false, answer: null, error: null }))

export const openAsk = () => useAsk.setState({ open: true })
export const closeAsk = () => useAsk.setState({ open: false })
export { NO_RECORD, QUESTION_MAX }

export async function ask(question: string): Promise<void> {
  const q = question.trim()
  if (q.length < 2 || useAsk.getState().busy) return
  const token = (await supabase?.auth.getSession())?.data.session?.access_token
  if (!token) return void useAsk.setState({ error: 'Sign in to ask the office.', answer: null })
  useAsk.setState({ busy: true, error: null })
  try {
    const res = await fetch(`${serverUrl()}/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ question: q }),
    })
    const body = (await res.json().catch(() => ({}))) as AskResponse & { error?: string }
    if (!res.ok) useAsk.setState({ error: body.error ?? 'Could not answer right now.', answer: null })
    else useAsk.setState({ answer: body, error: null })
  } catch {
    useAsk.setState({ error: 'Could not reach the office server.', answer: null })
  } finally {
    useAsk.setState({ busy: false })
  }
}
