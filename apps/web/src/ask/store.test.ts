import { beforeEach, expect, it, vi } from 'vitest'
import type { AskResponse } from '@office/shared'

const call = vi.hoisted(() => vi.fn())
vi.mock('../ada/store', () => ({ call }))
const { ask, useAsk } = await import('./store')

const answer = (question: string) => ({ question, options: [] }) as unknown as AskResponse
let settle: (a: AskResponse) => void
beforeEach(() => {
  call.mockImplementation(() => new Promise((r) => { settle = r }))
  useAsk.setState({ busy: false, answer: null, error: null })
})

it('does not leave the last answer standing under a new question', async () => {
  useAsk.setState({ answer: answer('Which one?') })
  const picked = ask('Which one?', { kind: 'client', refId: 'a' } as never)
  expect(useAsk.getState()).toMatchObject({ busy: true, answer: { question: 'Which one?' } }) // the choices stay in view
  settle(answer('Which one? Acme'))
  await picked
  expect(useAsk.getState().answer?.question).toBe('Which one? Acme')
  const next = ask('When do we go live?')
  expect(useAsk.getState()).toMatchObject({ busy: true, answer: null })
  settle(answer('When do we go live?'))
  await next
  expect(useAsk.getState()).toMatchObject({ busy: false, answer: { question: 'When do we go live?' } })
})
