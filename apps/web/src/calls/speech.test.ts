import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EarEvent } from './ear'
import type { openEar } from './openEar'
import { beganAnew, chromeSpeech, spokenEnglish, withTail, type Said } from './speech'

type Part = [text: string, final?: boolean]

/** Chrome's recogniser, as far as we use it. */
class Fake {
  static all: Fake[] = []
  lang = ''
  continuous = false
  onaudiostart: (() => void) | null = null
  onresult: ((e: { results: { isFinal: boolean; 0: { transcript: string } }[] }) => void) | null = null
  onerror: ((e: { error: string }) => void) | null = null
  onend: (() => void) | null = null
  track: unknown = null
  did: string[] = []
  constructor() { Fake.all.push(this) }
  start(track: unknown) { this.track = track }
  stop() { this.did.push('stop') }
  abort() { this.did.push('abort'); this.fails('aborted') }
  hears(...parts: Part[]) { this.onresult?.({ results: parts.map(([transcript, final]) => ({ isFinal: Boolean(final), 0: { transcript } })) }) }
  ends(...parts: Part[]) { if (parts.length) this.hears(...parts); this.onend?.() }
  fails(error: string) { this.onerror?.({ error }); this.onend?.() }
}

const mic = { readyState: 'live' } as MediaStreamTrack

const tick = () => vi.advanceTimersByTimeAsync(0)

async function listening() {
  const lines: string[] = []
  const running: string[] = []
  const errors: string[] = []
  const times: Said[] = []
  const told: unknown[] = []
  let event: (e: EarEvent) => void = () => undefined
  const closed = vi.fn()
  const open: typeof openEar = async (_mic, onEvent) => {
    event = onEvent
    return { tracks: ['one', 'two'] as unknown as MediaStreamTrack[], tell: (m) => told.push(m), close: closed }
  }
  const source = chromeSpeech('en-US', open)
  source.start(mic, (text, final) => { (final ? lines : running).push(text); if (final) times.push(final) }, (code) => errors.push(code))
  await tick()
  return {
    source, lines, running, errors, told, closed, times,
    begun: (id: number) => event({ type: 'begun', id }),
    /** Somebody talked for so many seconds, and all of it was played. */
    played: (id: number, seconds = 1, parts = 1) => event({ type: 'played', id, seconds, parts }),
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  Fake.all = []
  vi.stubGlobal('window', { webkitSpeechRecognition: Fake })
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 Chrome/159.0.0.0 Safari/537.36', languages: ['en-US'] })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('listening to a microphone', () => {
  it('gives each utterance a recogniser of its own, played from its start once that one listens', async () => {
    const { lines, running, told, times, begun, played } = await listening()
    const began = Date.now()
    begun(1)
    expect([Fake.all.length, Fake.all[0].track, told]).toEqual([1, 'one', []])
    Fake.all[0].onaudiostart?.()
    expect(told).toEqual([{ play: 0, id: 1 }])
    Fake.all[0].hears(['the product pages'], [' are migrated'])
    expect(running).toEqual(['the product pages are migrated']) // whole, however Chrome splits it
    expect(Fake.all[0].did).toEqual([])
    await vi.advanceTimersByTimeAsync(2000)
    played(1, 1.8)
    await vi.advanceTimersByTimeAsync(1000)
    expect(Fake.all[0].did).toEqual([]) // it still works on the last words
    await vi.advanceTimersByTimeAsync(500)
    expect(Fake.all[0].did).toEqual(['stop'])
    Fake.all[0].ends(['the product pages are migrated', true])
    await tick()
    expect(lines).toEqual(['the product pages are migrated'])
    expect(times).toEqual([{ began, lastedMs: 1800 }])
    expect(told.at(-1)).toEqual({ forget: 1 })
  })

  it('starts on the next while the last is still being written, and keeps them in order', async () => {
    const { lines, begun, played } = await listening()
    begun(1); begun(2); begun(3)
    expect(Fake.all.map((r) => r.track)).toEqual(['one', 'two']) // the third waits for a free one
    played(2)
    Fake.all[1].ends(['second', true])
    await tick()
    expect(lines).toEqual([])
    expect(Fake.all[2].track).toBe('two')
    played(1)
    Fake.all[0].ends(['first', true])
    played(3)
    Fake.all[2].ends(['third', true])
    await tick()
    expect(lines).toEqual(['first', 'second', 'third'])
  })

  it('keeps words that were heard and then dropped, or cut off, and says nothing of noise', async () => {
    const { lines, errors, begun, played } = await listening()
    begun(1)
    Fake.all[0].hears(['I will finish it by January'], [' 18'])
    Fake.all[0].hears(['I will finish it by January'])
    played(1)
    Fake.all[0].ends(['I will finish it by January', true])
    await tick()
    begun(2)
    Fake.all[1].hears(['the line broke while'])
    Fake.all[1].fails('network')
    await tick()
    begun(3)
    played(3, 0.5)
    Fake.all[2].fails('no-speech')
    await tick()
    expect(lines).toEqual(['I will finish it by January 18', 'the line broke while'])
    expect(errors).toEqual([])
  })

  it('keeps the beginning when Chrome loses its place and starts its text anew', async () => {
    const { lines, running, begun, played } = await listening()
    begun(1)
    Fake.all[0].hears(['quick round'])
    await vi.advanceTimersByTimeAsync(1100)
    Fake.all[0].hears(['Labs'])
    played(1)
    Fake.all[0].ends(['Labs', true])
    await tick()
    expect([running.at(-1), lines]).toEqual(['quick round Labs', ['quick round Labs']])
  })

  it('hears an utterance again, part by part, when far too few words came out', async () => {
    const { lines, told, begun, played } = await listening()
    begun(1)
    played(1, 4.5, 2)
    Fake.all[0].ends(['by the', true])
    await tick()
    expect(lines).toEqual([])
    Fake.all[1].onaudiostart?.()
    played(1, 4.5, 2)
    Fake.all[1].ends(['understood', true])
    await tick()
    Fake.all[2].onaudiostart?.()
    played(1, 4.5, 2)
    Fake.all[2].ends(['we will send you the test results by the 12th', true])
    await tick()
    expect(told).toEqual([{ play: 0, id: 1, part: 0 }, { play: 0, id: 1, part: 1 }, { forget: 1 }])
    expect(lines).toEqual(['understood we will send you the test results by the 12th'])
    // in one piece: once more, in a long session; and it stays with the fuller text
    begun(2)
    expect(Fake.all[3].continuous).toBe(false)
    played(2, 3)
    Fake.all[3].ends(['anchor the', true])
    await tick()
    expect(Fake.all[4].continuous).toBe(true)
    played(2, 3)
    Fake.all[4].ends(['anchor', true])
    await tick()
    expect(lines.at(-1)).toBe('anchor the')
  })

  it('does not hear anything again while others wait, or after leaving', async () => {
    const { source, lines, begun, played } = await listening()
    begun(1); begun(2); begun(3)
    played(1, 5)
    Fake.all[0].ends(['by the', true])
    await tick()
    expect(lines).toEqual(['by the'])
    source.stop()
    played(2, 5)
    Fake.all[1].ends(['so that', true])
    played(3, 5)
    Fake.all[2].ends(['is', true])
    await tick()
    expect([lines, Fake.all.length]).toEqual([['by the', 'so that', 'is'], 3])
  })

  it('has an utterance played again when its recogniser fails, three times at most', async () => {
    const { lines, errors, begun, played } = await listening()
    begun(1)
    Fake.all[0].fails('network')
    await vi.advanceTimersByTimeAsync(300)
    expect(Fake.all).toHaveLength(2)
    played(1)
    Fake.all[1].ends(['here it is', true])
    await tick()
    expect([lines, errors]).toEqual([['here it is'], []])
    begun(2)
    for (const n of [2, 3, 4]) { Fake.all[n].fails('network'); await vi.advanceTimersByTimeAsync(1000) }
    expect([Fake.all.length, errors]).toEqual([5, ['network']])
    begun(3) // and goes on with the next
    played(3)
    Fake.all[5].ends(['back again', true])
    await tick()
    expect(lines).toEqual(['here it is', 'back again'])
  })

  it('does not wait for a recogniser that never begins or never ends', async () => {
    const { lines, begun, played } = await listening()
    begun(1)
    await vi.advanceTimersByTimeAsync(8300)
    expect([Fake.all[0].did, Fake.all.length]).toEqual([['abort'], 2])
    Fake.all[1].onaudiostart?.()
    Fake.all[1].hears(['what was heard so far'])
    played(1)
    await vi.advanceTimersByTimeAsync(5500)
    expect([Fake.all[1].did, lines]).toEqual([['stop', 'abort'], ['what was heard so far']])
  })

  it('gives up when it is not allowed to listen', async () => {
    const { errors, begun } = await listening()
    begun(1)
    Fake.all[0].fails('not-allowed')
    await tick()
    begun(2)
    await vi.advanceTimersByTimeAsync(5000)
    expect([Fake.all.length, errors]).toEqual([1, ['not-allowed']])
  })

  it('muted in the middle of a sentence, still writes it down, and then lets go of the microphone', async () => {
    const { source, lines, told, closed, begun, played } = await listening()
    begun(1)
    source.stop()
    expect(told).toEqual([{ finish: true }])
    expect(closed).not.toHaveBeenCalled()
    played(1)
    Fake.all[0].ends(['before I go on mute', true])
    await tick()
    expect(lines).toEqual(['before I go on mute'])
    expect(closed).toHaveBeenCalledOnce()
  })

  it('needs Chrome and a live microphone', () => {
    const errors: string[] = []
    chromeSpeech('en-US').start({ readyState: 'ended' } as MediaStreamTrack, () => undefined, (code) => errors.push(code))
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 Firefox/150.0', languages: [] })
    const other = chromeSpeech('en-US')
    other.start(mic, () => undefined, (code) => errors.push(code))
    expect([other.supported, errors]).toEqual([false, ['no-audio-track', 'unsupported']])
  })
})

describe('withTail', () => {
  it('puts the lost end back, and nothing else', () => {
    expect(withTail('move it to February', 'move it to February 5')).toBe('move it to February 5')
    expect(withTail('I will send acme the report by January', 'I will send at me the report by January 15')).toBe('I will send acme the report by January 15')
    expect(withTail('that task is done', 'that task is done')).toBe('that task is done')
    expect(withTail('the go live date', 'the girl life day')).toBe('the go live date')
    expect(withTail('yes', 'yes we can')).toBe('yes')
  })
})

describe('beganAnew', () => {
  it('tells a new beginning from second thoughts', () => {
    expect(beganAnew('Labs', 'quick round', 1100)).toBe(true)
    expect(beganAnew('python', 'by the', 150)).toBe(false) // it only thought again
    expect(beganAnew('Friday', 'Friday 12th', 1100)).toBe(false)
    expect(beganAnew('the staging server', 'quick round', 1100)).toBe(true)
    expect(beganAnew('picture of disc space', "it's", 1100)).toBe(false) // one word may well have been wrong
    expect(beganAnew('Labs', '', 5000)).toBe(false)
  })
})

describe('spokenEnglish', () => {
  it('listens for the English the browser is set to', () => {
    expect(spokenEnglish(['hi-IN', 'en-IN', 'en-US', 'en'])).toBe('en-IN')
    expect(spokenEnglish(['en', 'de-DE'])).toBe('en-US')
    expect(spokenEnglish([])).toBe('en-US')
  })
})
