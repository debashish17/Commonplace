import { NO_RECORD, QUESTION_MAX, type AskAbout, type AskResponse } from '@office/shared'
import { create } from 'zustand'
import { call } from '../ada/store'

/** Ask the office (M6): the dialog's state and the one call to the server's /ask. */
type Ask = {
  open: boolean
  /** The question last asked, from here or from elsewhere on the page. */
  asked: string
  busy: boolean
  answer: AskResponse | null
  error: string | null
}
export const useAsk = create<Ask>(() => ({ open: false, asked: '', busy: false, answer: null, error: null }))

export const openAsk = () => useAsk.setState({ open: true })
export const closeAsk = () => useAsk.setState({ open: false })
export { NO_RECORD, QUESTION_MAX }

/** Ask; `about` is the record picked when the question fitted several. */
export async function ask(question: string, about?: AskAbout): Promise<void> {
  const q = question.trim()
  if (q.length < 2 || useAsk.getState().busy) return
  // An old answer must not stand under a new question; the choices stay while one of them is looked up.
  useAsk.setState((s) => ({ asked: q, busy: true, error: null, answer: about ? s.answer : null }))
  try {
    useAsk.setState({ answer: await call<AskResponse>('/ask', { question: q, ...(about ? { about } : {}) }), error: null })
  } catch (e) {
    useAsk.setState({ error: e instanceof Error ? e.message : 'Could not answer right now.', answer: null })
  } finally {
    useAsk.setState({ busy: false })
  }
}
