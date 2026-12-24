import { describe, expect, it, vi } from 'vitest'
import { FRESH_MS, lastAnswer, sharedAnswer, watchAnswers } from './kept'

/** A loader that answers 1, then 2, and so on. */
const counting = () => { let n = 0; return vi.fn(async () => (n += 1)) }

describe('answers several views share', () => {
  it('asks once for views that open together, and again for one that opens later', async () => {
    const load = counting()
    let time = 0
    const badge = vi.fn()
    watchAnswers(load, badge)
    expect(await Promise.all([sharedAnswer(load, 0, 'theo', () => time), sharedAnswer(load, 0, 'theo', () => time)])).toEqual([1, 1])
    time = FRESH_MS - 1
    expect(await sharedAnswer(load, 0, 'theo', () => time)).toBe(1)
    time = FRESH_MS
    const later = sharedAnswer(load, 0, 'theo', () => time)
    expect(lastAnswer(load, 'theo')).toBe(1) // shown meanwhile, instead of "Loading…"
    expect(await later).toBe(2)
    expect(badge.mock.calls).toEqual([[1], [2]]) // the view that was open all along follows
  })

  it('asks again at once after a change, and an overtaken answer reaches nobody', async () => {
    const waiting: ((n: number) => void)[] = []
    const load = () => new Promise<number>((done) => waiting.push(done))
    const show = vi.fn()
    const stop = watchAnswers(load, show)
    const [old, now] = [sharedAnswer(load, 0, 'theo'), sharedAnswer(load, 1, 'theo')]
    waiting[1](2)
    await now
    waiting[0](1)
    await old
    expect(show.mock.calls).toEqual([[2]])
    expect(lastAnswer(load, 'theo')).toBe(2)
    stop()
    const third = sharedAnswer(load, 2, 'theo')
    waiting[2](3)
    await third
    expect(show).toHaveBeenCalledTimes(1)
  })

  it("never shows one person another's answer, and does not keep a failure", async () => {
    const load = counting()
    await sharedAnswer(load, 0, 'maya')
    expect(lastAnswer(load, 'sam')).toBeNull()
    expect(await sharedAnswer(load, 0, 'sam')).toBe(2)
    const fails = vi.fn(() => Promise.reject(new Error('offline')))
    await expect(sharedAnswer(fails, 0, 'sam')).rejects.toThrow('offline')
    await expect(sharedAnswer(fails, 0, 'sam')).rejects.toThrow('offline')
    expect(fails).toHaveBeenCalledTimes(2)
  })
})
