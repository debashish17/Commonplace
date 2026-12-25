import type { AgentReply } from '@office/shared'
import { create } from 'zustand'
import { changed, sentence } from '../access/data'
import { supabase } from '../auth/store'
import { serverUrl } from '../net/server'

/** Ada (M8): the chat with the AI coworker, and the calls to the server's signed-in routes. */
export type Turn = { role: 'user'; text: string } | { role: 'ada'; text: string; reply: AgentReply }
type Ada = { open: boolean; busy: boolean; turns: Turn[]; error: string | null }
export const useAda = create<Ada>(() => ({ open: false, busy: false, turns: [], error: null }))

export const openAda = (prompt?: string) => {
  useAda.setState({ open: true })
  if (prompt) void tellAda(prompt)
}
export const closeAda = () => useAda.setState({ open: false })

async function token(): Promise<string | null> {
  return (await supabase?.auth.getSession())?.data.session?.access_token ?? null
}

export async function call<T>(path: string, body?: unknown): Promise<T> {
  const t = await token()
  if (!t) throw new Error('Sign in first.')
  const res = await fetch(`${serverUrl()}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${t}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => null)
  if (!res) throw new Error('Could not reach the office server.')
  const out = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(out.error ? sentence(out.error) : 'That did not work right now. Try again.')
  return out
}

export async function tellAda(text: string): Promise<void> {
  const t = text.trim()
  if (!t || useAda.getState().busy) return
  useAda.setState((s) => ({ busy: true, error: null, turns: [...s.turns, { role: 'user', text: t }] }))
  const messages = useAda.getState().turns.slice(-10).map((m) => ({ role: m.role, text: m.text.slice(0, 2000) }))
  try {
    const reply = await call<AgentReply>('/agent', { messages })
    useAda.setState((s) => ({ turns: [...s.turns, { role: 'ada', text: reply.reply, reply }] }))
    if (reply.drafts.length) changed() // My day keeps them
  } catch (e) {
    useAda.setState({ error: e instanceof Error ? e.message : 'Ada could not do that right now.' })
  } finally {
    useAda.setState({ busy: false })
  }
}
